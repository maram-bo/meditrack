# Procédure — Secret exposé : « révoquer d'abord, purger ensuite »

> Réponse à une fuite de secret dans le dépôt. Répond à l'exigence 4.4 du cahier
> des charges. **Principe directeur : un secret poussé est compromis.** La priorité
> absolue est de le **révoquer**, pas de le cacher.

## 1. Détection (automatique)

Le pipeline arrête tout secret poussé, à **deux** niveaux :
- **Gitleaks** (`secrets-gitleaks`) : scanne l'historique Git de la branche → échec si un secret est détecté.
- **Trivy image** (`scan-trivy-image`) : le scanner de secrets de Trivy trouve aussi le secret **embarqué dans l'image** (via `COPY . .`).

Conséquence : le job `deploy` est **ignoré** → aucune image contenant le secret n'est publiée.

*Démonstration réalisée : un fichier `fuite-config.txt` contenant `API_KEY = "..."` poussé sur une branche jetable → run en échec, `secrets-gitleaks` et `scan-trivy-image` rouges.*

## 2. Réaction — dans cet ordre

### Étape 1 — RÉVOQUER d'abord (immédiat, non négociable)
Dès la détection, **invalider / renouveler le secret côté service** (console du fournisseur : rotation de clé API, changement de mot de passe, nouveau secret JWT…). 

Pourquoi en premier : le secret est déjà dans les clones, les forks, les caches et l'historique côté serveur. **Purger Git ne le « dé-expose » pas.** Tant qu'il n'est pas révoqué, il reste utilisable par un attaquant.

### Étape 2 — PURGER ensuite (nettoyer l'historique)
Effacer le secret de **tout** l'historique Git avec `git filter-repo`.

- Si le secret est dans un **fichier dédié** (ex. un `.env` committé par erreur) :
  ```bash
  git filter-repo --path fuite-config.txt --invert-paths --force
  ```
- Si le secret est **à l'intérieur d'un fichier à conserver**, utiliser un remplacement :
  ```bash
  # expressions.txt contient une ligne : sk_live_FAKEabcdef0123456789XYZ==>REVOQUE
  git filter-repo --replace-text expressions.txt --force
  ```

Vérifier que le secret a disparu :
```bash
git log --all -p | grep -c "sk_live_FAKEabcdef"   # doit afficher 0
```

Puis, en conditions réelles, **réécrire le dépôt partagé** (opération coordonnée) :
```bash
git push --force --all
git push --force --tags
```
⚠️ `filter-repo` réécrit **tous** les identifiants de commits : toute l'équipe doit **re-cloner** (ou réaligner sa copie). À coordonner avant le force-push.

### Étape 3 — PRÉVENIR la récidive
- `.gitignore` sur les fichiers de secrets (`.env`, etc.) — déjà en place.
- Gitleaks en **pre-commit hook** (bloquer *avant* le push, pas seulement en CI).
- Stocker les secrets dans un **gestionnaire** (Secret Kubernetes, coffre-fort), jamais dans le code.

## 3. Démonstration vs réalité (honnêteté)

- La démo a été faite sur un **clone isolé** : on ne réécrit **jamais** l'historique partagé de `main`/`vulnerable` sans coordination d'équipe.
- Le secret de démo est **factice** → l'étape « révoquer » est documentée, pas exécutée.
- Supprimer la branche de démo retire la référence, mais le commit orphelin peut subsister côté GitHub jusqu'au ramassage ; pour un vrai secret, contacter le support de la forge **en plus** de la révocation.

## 4. Références
- Détection : `.gitleaks.toml`, job `secrets-gitleaks` et `scan-trivy-image` dans `.github/workflows/devsecops.yml`.
- Outil de purge : `git filter-repo` (https://github.com/newren/git-filter-repo).