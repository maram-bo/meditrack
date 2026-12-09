# Pipeline CI/CD et sécurité — MediTrack

Pipeline CI/CD + SAST / SCA / Secrets / IaC

## Objectif

Automatiser la construction, les tests et l'analyse de sécurité de MediTrack à
chaque `git push`, et **empêcher le déploiement** d'une version qui contient un
secret ou une vulnérabilité critique (*shift-left security* : les failles sont
détectées dès le commit, pas en production).

## Fichiers livrés

| Fichier | Rôle |
|---|---|
| `.gitlab-ci.yml` | Pipeline GitLab CI/CD : build → test → scan → deploy |
| `.github/workflows/devsecops.yml` | Même pipeline pour GitHub Actions (le dépôt de l'équipe est sur GitHub) |
| `.semgrep/meditrack-rules.yml` | Règles SAST Semgrep propres au projet (VULN-01, VULN-06) |
| `.gitleaks.toml` | Configuration Gitleaks : règles par défaut + règles projet (VULN-04) |
| `scripts/scan-local.sh` | Lance tous les scans en local avec Docker (mêmes versions que la CI) |

## Architecture du pipeline

Sur GitHub Actions, les contrôles sont **chaînés** (`needs`) pour apparaître en
**stages séparés** ; `if: always()` force chaque contrôle à s'exécuter même si le
précédent a échoué (sinon les suivants seraient *skipped* et on perdrait la preuve
« pipeline qui bloque »).

```
build → smoke-test → secrets-gitleaks → sast-semgrep → sca-npm-audit
      → sca-trivy-fs → scan-trivy-image → iac-trivy-config → deploy

 build            : docker build, vérif non-root, sauvegarde de l'image
 smoke-test       : npm ci, node --check, /health, /metrics
 secrets-gitleaks : secrets (branche courante, --log-opts=HEAD)
 sast-semgrep     : analyse statique du code (SAST)
 sca-npm-audit    : dépendances (SCA)
 sca-trivy-fs     : dépendances (SCA, 2e outil)
 scan-trivy-image : image Docker finale
 iac-trivy-config : fichiers de déploiement k8s/ (IaC)
 deploy           : tag :latest + push registry — UNIQUEMENT si tout est vert ET branche main
```

- **build** : construit l'image, vérifie qu'elle ne tourne pas en `root`.
- **smoke-test** : l'application démarre et répond sur `/health` et `/metrics`.
- **scan** : les **5 contrôles de sécurité** exigés (détails ci-dessous).
- **deploy** : publie l'image `:latest` (déployée ensuite sur Kubernetes). Le job
  dépend (`needs`) de **tous** les contrôles : un seul contrôle bloquant en échec
  ⇒ `deploy` est ignoré.

## Les 5 contrôles de sécurité

| Contrôle | Outil | Type | Ce qu'il analyse | Détecte dans MediTrack |
|---|---|---|---|---|
| Secrets | **Gitleaks** | Secrets | Historique Git de la **branche courante** | **VULN-04** : `FAKE_API_KEY_...` (`src/config.js`) |
| SAST | **Semgrep** | Code | Code source JS + templates EJS | **VULN-01** (SQLi) · **VULN-06** (XSS) |
| Dépendances | **npm audit** | SCA | `package-lock.json` | **VULN-05** : `ejs` 3.1.6 (CVE-2022-29078) |
| Dépendances | **Trivy fs** | SCA | Dépendances du projet | **VULN-05** + autres |
| Image | **Trivy image** | Image | Paquets Alpine + `node_modules` de l'image | CVE de l'image de base et dépendances embarquées |
| IaC | **Trivy config** | IaC | Fichiers de déploiement `k8s/` | misconfigurations (ex. tag `:latest`, ConfigMap sensible) |

> Les **dépendances** sont couvertes par deux outils (npm audit + Trivy) : défense
> en profondeur. Les 5 catégories exigées par le cahier des charges (SAST, SCA,
> image, secrets, IaC) sont ainsi toutes présentes.

### Pourquoi un scan de secrets *par branche* (`--log-opts=HEAD`) ?

Le projet a deux branches : `vulnerable` (le « avant », qui contient
**volontairement** le secret VULN-04 dans son historique) et `main` (le « après »
corrigé, propre). Comme `actions/checkout@v4` avec `fetch-depth: 0` récupère
**toutes** les branches, Gitleaks scannait par défaut l'historique de `vulnerable`
même sur le run `main`, et faisait échouer `main` à tort. L'option
`--log-opts=HEAD` limite Gitleaks à l'historique de **la branche en cours** :

- run `vulnerable` → Gitleaks trouve **VULN-04** (1 secret) → 🔴 (voulu) ;
- run `main` → **aucun secret** → 🟢.

### Pourquoi des règles personnalisées ?

- **Gitleaks** : ses règles par défaut **ne détectent pas** les secrets de
  MediTrack (`no leaks found`) car elles cherchent des chaînes à forte entropie
  ou des formats connus (AWS, GitHub…). `.gitleaks.toml` garde les règles par
  défaut (`useDefault = true`) et ajoute 3 règles projet (clé d'API en dur,
  secret JWT en dur, mot de passe dans une URL PostgreSQL).
- **Semgrep** : les packs communautaires (`p/javascript`, `p/expressjs`,
  `p/nodejs`) sont conservés, et deux règles projet garantissent la détection de
  VULN-01 (concaténation dans `db.query`) et VULN-06 (`<%- variable %>`). Les
  `<%- include(...) %>` légitimes ne sont pas signalés (pas de faux positifs).

## Politique de blocage

| Résultat | Décision | Job | Mise en œuvre |
|---|---|---|---|
| Secret détecté (Gitleaks) | **Bloquant** | 🔴 | sortie non nulle de gitleaks |
| Faille SAST de sévérité `ERROR` (Semgrep) | **Bloquant** | 🔴 | `semgrep --severity ERROR --error` |
| Vulnérabilité **CRITICAL** (npm audit / Trivy fs / Trivy image) | **Bloquant** | 🔴 | `--audit-level=critical` / `trivy --exit-code 1` |
| Misconfiguration IaC **CRITICAL** (Trivy config) | **Bloquant** | 🔴 | `trivy config --severity CRITICAL --exit-code 1` |
| **HIGH / MEDIUM** (Trivy fs / image / config) | Avertissement | 🟠 | `--exit-code 0` (`continue-on-error`) |
| LOW | Information | 🟢 | visible dans les rapports |

**Justification :**
- Un **secret** commité est compromis dès le push (il reste dans l'historique),
  d'où un blocage systématique quelle que soit sa « gravité ».
- Une **CRITICAL** est souvent exploitable à distance (ex. VULN-05 : exécution de
  code) : on ne déploie pas.
- Bloquer sur **HIGH** paralyserait l'équipe (beaucoup de HIGH sans correctif
  disponible, notamment dans les images de base et les misconfigs IaC) : on
  avertit pour qu'ils soient traités **sous échéance**, sans arrêter la livraison.
- Le **même seuil (CRITICAL)** s'applique à tous les contrôles : politique
  uniforme et non arbitraire.

## Résultat attendu

Le scan étant fait **par branche**, le résultat diffère :

| Job | `vulnerable` (avant) | `main` (après) |
|---|---|---|
| build | ✅ | ✅ |
| smoke-test | ✅ | ✅ |
| secrets-gitleaks | 🔴 VULN-04 | ✅ |
| sast-semgrep | 🔴 VULN-01 + VULN-06 | ✅ |
| sca-npm-audit | 🔴 ejs CRITICAL (VULN-05) | ✅ |
| sca-trivy-fs | 🔴 ejs CRITICAL (VULN-05) | ✅ |
| scan-trivy-image | 🔴 / 🟠 selon CVE | ✅ / 🟠 |
| iac-trivy-config | 🟢 (MEDIUM seulement, non bloquant) | 🟢 |
| deploy | ⛔ ignoré (pipeline rouge) | ✅ image publiée |

C'est le comportement voulu : **le pipeline bloque la mise en production d'une
application vulnérable** et autorise le déploiement de la version corrigée.

## Sécurité de la chaîne CI elle-même

- **Versions des outils fixées** (`aquasec/trivy:0.69.3`,
  `zricethezav/gitleaks:v8.28.0`, `semgrep/semgrep:1.184.0`), jamais `latest`.
  En mars 2026, l'écosystème Trivy a été compromis (**CVE-2026-33634**) : la
  0.69.3 est une version déclarée sûre.
- **Pas d'actions tierces** pour les scanners dans le workflow GitHub : outils
  lancés via leur image Docker officielle.
- Identifiants du registre fournis par `GITHUB_TOKEN` (GitHub) ou
  `$CI_REGISTRY_*` (GitLab) : **aucun secret écrit dans le pipeline**.
- Les rapports affichent les secrets **masqués** (`--redact`).

## Lancer les scans en local

Prérequis : Docker Desktop démarré. Depuis la racine du projet :

```bash
bash scripts/scan-local.sh              # tous les scans
bash scripts/scan-local.sh gitleaks     # un seul : gitleaks | semgrep | npm | trivy-fs | trivy-image
```

Les rapports JSON sont écrits dans `reports/`. Le script affiche un résumé et
indique si le pipeline serait rouge ou vert.

## Limites

- L'analyse statique ne voit pas les failles de logique : **VULN-02** (IDOR) et
  **VULN-03** (`/debug`) ne sont pas détectées par ces outils → c'est le rôle du
  **DAST (OWASP ZAP)**.
- Le scan IaC bloque au niveau CRITICAL ; des misconfigurations MEDIUM réelles
  subsistent (ex. image `k8s` en `:latest` à épingler par digest) et sont à
  traiter sous échéance.
- Les règles personnalisées ciblent les motifs de ce projet ; elles complètent
  mais ne remplacent pas une revue de code.