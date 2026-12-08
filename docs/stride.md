# Modèle de menace STRIDE — MediTrack

> **Objet.** Ce document identifie les menaces pesant sur MediTrack selon la méthode **STRIDE**, les relie à la cartographie **OWASP Top 10:2025** et aux failles volontaires du projet (VULN-01 à VULN-08), et précise l'état des contre-mesures. Il répond à l'exigence 4.2 du cahier des charges.
>
> **Périmètre.** Application MediTrack (backend Express, base PostgreSQL, authentification à rôles, données de santé), sa conteneurisation et son déploiement Kubernetes local. Les tests offensifs ne visent **que** l'instance locale de l'équipe.

---

## 1. Méthode

STRIDE classe les menaces en six familles, chacune étant l'opposé d'une propriété de sécurité :

| Menace | Propriété violée |
|--------|------------------|
| **S**poofing (usurpation) | Authentification |
| **T**ampering (altération) | Intégrité |
| **R**epudiation (répudiation) | Non-répudiation / traçabilité |
| **I**nformation disclosure (divulgation) | Confidentialité |
| **D**enial of service (déni de service) | Disponibilité |
| **E**levation of privilege (élévation de privilège) | Autorisation |

L'analyse est menée **par élément** du système (processus, flux, stockage) et **par frontière de confiance**.

---

## 2. Décomposition du système

### 2.1 Acteurs et rôles
- **Anonyme** (Internet) : visiteur non authentifié, page d'accueil et inscription.
- **Patient** : consulte ses propres dossiers, rendez-vous, ordonnances.
- **Médecin** : consulte les patients qu'il suit, rédige notes et ordonnances.
- **Secrétaire** : gère l'agenda et les rendez-vous (pas d'accès aux dossiers médicaux).
- **Administrateur** : gestion des utilisateurs.

### 2.2 Actifs à protéger (par sensibilité décroissante)
1. **Dossiers médicaux** (diagnostics, notes, ordonnances) — données de santé, sensibilité maximale.
2. **Identifiants** : hachages bcrypt des mots de passe.
3. **Secret de signature JWT** : sa fuite permet de forger n'importe quelle session.
4. **Jetons de session** (cookies JWT `httpOnly`).
5. **Données personnelles** : noms, e-mails.
6. **Secrets d'infrastructure** : `DATABASE_URL`, mot de passe PostgreSQL, clés.

### 2.3 Frontières de confiance (trust boundaries)
- **TB1 — Internet ↔ Application** : tout ce qui franchit cette limite est non fiable (entrées utilisateur, en-têtes, cookies).
- **TB2 — Application ↔ Base de données** : la base ne doit jamais faire confiance à une requête non paramétrée.
- **TB3 — Application ↔ Service de notification**.
- **TB4 — Pod ↔ Pod dans le cluster** : contrôlée par NetworkPolicy (refus par défaut).
- **TB5 — Chaîne CI/CD ↔ Registre ↔ Cluster** : intégrité de l'image livrée.

---

## 3. Analyse STRIDE

État des contre-mesures : ✅ en place sur `main` · 🟡 défini dans les manifestes, à déployer · ⏳ planifié.

### S — Spoofing (usurpation d'identité)
**Menaces**
- Vol ou rejeu de session ; usurpation d'un compte médecin/admin.
- **Forge de JWT** si le secret de signature fuit (lié à **VULN-03** `/debug` qui expose `JWT_SECRET`).
- Inscription directe en rôle privilégié (**VULN-07** mass assignment).
- Attaque par force brute / credential stuffing sur `/api/auth/login` (pas de limitation de débit).

**OWASP 2025 :** A07 Authentication Failures, A01 Broken Access Control.

**Contre-mesures**
- Mots de passe hachés en **bcrypt** ✅ ; cookie JWT `httpOnly` + `sameSite=lax` ✅.
- `JWT_SECRET` fourni par l'environnement, **jamais exposé** (`/debug` supprimé sur `main`) ✅.
- Inscription publique forcée en rôle `patient` ✅.
- **Limitation de débit** sur l'authentification ⏳.

### T — Tampering (altération de données)
**Menaces**
- **Injection SQL** pour lire/modifier la base (**VULN-01**).
- **XSS stocké** injectant du contenu actif dans les notes (**VULN-06**).
- Altération du champ `role` à l'inscription (**VULN-07**).
- Altération de l'image conteneur dans la chaîne d'approvisionnement.

**OWASP 2025 :** A05 Injection, A08 Software or Data Integrity Failures, A03 Software Supply Chain Failures.

**Contre-mesures**
- **Requêtes paramétrées** (`$1`) ✅ ; échappement de sortie `<%= %>` + **CSP** (helmet) ✅.
- Validation des entrées (longueurs, format e-mail) ✅.
- Image à version **épinglée par digest**, scan Trivy, actions CI non tierces ✅.

### R — Repudiation (répudiation)
**Menaces**
- Un utilisateur nie une action faute de journal fiable.
- Journaux non corrélés (pas d'identifiant de requête), ou contenant des données sensibles (ex. e-mail journalisé sur `login_failed`).

**OWASP 2025 :** A09 Security Logging & Alerting Failures.

**Contre-mesures**
- Journaux structurés JSON des événements d'authentification ✅ (partiel).
- **Identifiant de corrélation** par requête et suppression des e-mails des journaux ⏳.
- Détection d'au moins une attaque dans la télémétrie ⏳ (exigence 4.7).

### I — Information Disclosure (divulgation d'information)
**Menaces**
- **IDOR** : lecture des dossiers d'autres patients (**VULN-02**).
- **`/debug`** exposant `process.env` (`JWT_SECRET`, `DATABASE_URL`) (**VULN-03**).
- **Secret en dur** dans le code source et l'historique Git (**VULN-04**).
- Extraction des hachages via **SQLi** (**VULN-01**).
- **Absence d'en-têtes de sécurité / CSP** facilitant l'exfiltration via XSS (**VULN-08**).

**OWASP 2025 :** A01 Broken Access Control, A02 Security Misconfiguration, A04 Cryptographic Failures.

**Contre-mesures**
- Contrôle d'accès au dossier (`peutAcceder`, 403) ✅ ; `/debug` supprimé ✅.
- Secrets lus depuis l'environnement / **Secret Kubernetes**, détection par **Gitleaks** en CI ✅.
- Requêtes paramétrées ✅ ; en-têtes de sécurité + CSP (helmet) ✅.
- Pages d'erreur génériques (pas de stack trace) ✅ ; compte BDD à moindre privilège ⏳.

### D — Denial of Service (déni de service)
**Menaces**
- Épuisement de ressources : absence de limitation de débit sur `/login` et la recherche.
- Requêtes coûteuses / connexions BDD saturées.

**OWASP 2025 :** pas de catégorie dédiée ; rattaché à A06 Insecure Design et A10 Mishandling of Exceptional Conditions.

**Contre-mesures**
- **Limites de ressources** CPU/mémoire du conteneur (requests/limits) 🟡.
- Requêtes bornées (`LIMIT`) ✅ ; **NetworkPolicy** limitant la surface 🟡.
- Supervision de la disponibilité (Alertmanager) ✅ (à fiabiliser).
- Limitation de débit applicative ⏳.

### E — Elevation of Privilege (élévation de privilège)
**Menaces**
- **Mass assignment** vers `admin`/`medecin` (**VULN-07**).
- **IDOR** pour franchir les cloisonnements de rôle (**VULN-02**).
- Conteneur exécuté en **root** → évasion.
- Charge de travail non conforme déployée dans le cluster.
- Forge de JWT privilégié via secret exposé (**VULN-03**).

**OWASP 2025 :** A01 Broken Access Control.

**Contre-mesures**
- Rôle forcé à `patient` ✅ ; middleware `requireRole` ✅.
- Image **non-root** (`runAsNonRoot`, `runAsUser 100`), `allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true`, `capabilities: drop ALL` 🟡.
- **Pod Security Admission** `baseline` imposé 🟡 ; **contrôle d'admission Kyverno** (rejet des pods non conformes) ⏳.
- RBAC Kubernetes à moindre privilège ⏳.

---

## 4. Synthèse — STRIDE × OWASP 2025 × failles

| STRIDE | Faille(s) | OWASP 2025 | Contre-mesure principale | État |
|--------|-----------|------------|--------------------------|------|
| Spoofing | VULN-03, VULN-07 | A07 / A01 | secret hors `/debug`, rôle forcé, bcrypt | ✅ (débit ⏳) |
| Tampering | VULN-01, VULN-06, VULN-07 | A05 / A08 / A03 | requêtes paramétrées, échappement + CSP | ✅ |
| Repudiation | — | A09 | journaux structurés + corrélation | ⏳ |
| Info. Disclosure | VULN-01, 02, 03, 04, 08 | A01 / A02 / A04 | contrôle d'accès, secrets env, en-têtes | ✅ |
| Denial of Service | — | A06 / A10 | limites de ressources, NetworkPolicy | 🟡 (débit ⏳) |
| Elev. of Privilege | VULN-02, VULN-07, VULN-03 | A01 | rôle forcé, non-root, admission | ✅ / 🟡 / ⏳ |

---

## 5. Risques résiduels et limites des contrôles (réflexion critique)

- **Un pipeline vert ne prouve pas la sécurité.** Le SAST (Semgrep) ne détecte pas les failles de logique : **VULN-02 (IDOR)** et **VULN-03 (`/debug`)** ne sont trouvées que par le test dynamique (ZAP). La couverture repose donc sur la complémentarité SAST + DAST.
- **Secrets de test uniquement.** Aucune valeur réelle n'est utilisée ; les secrets factices servent à démontrer la détection et la rotation (« révoquer d'abord, purger ensuite », exigence 4.4 ⏳).
- **Transport.** En local (minikube), les échanges sont en HTTP ; en production, TLS et HSTS seraient indispensables (TB1).
- **DoS.** Les limites de ressources atténuent l'épuisement mais ne remplacent pas une vraie limitation de débit applicative ni une protection de bordure.
- **Durcissement K8s non encore déployé.** Les contrôles 🟡 sont définis dans les manifestes mais doivent être **déployés et prouvés** (charge non conforme refusée par Kyverno, application joignable après segmentation — exigence 4.5).
- **Chiffrement au repos** de la base non traité dans ce périmètre.

---

## 6. Références
- OWASP Top 10:2025 — https://top10.owasp.org/2025/
- Microsoft STRIDE (The STRIDE Threat Model).
- Fiches de failles du projet : `docs/vulnerabilites.md` ; correctifs : `fixes/VULN-0X.md`.