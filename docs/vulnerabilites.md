# Fiches de vulnérabilités - MediTrack (branche `vulnerable`)

> **Cadre pédagogique.** Ces failles sont volontaires. Toutes les démonstrations visent **uniquement l'application locale** (`http://localhost:3000`) avec des données fictives. Ne jamais les reproduire sur un système qui ne vous appartient pas.

| ID | Faille | Catégorie OWASP Top 10 (2025) | Fichier |
|----|--------|-------------------------------|---------|
| VULN-01 | Injection SQL | A05 - Injection | `src/routes/medecin.js` |
| VULN-02 | IDOR | A01 - Broken Access Control | `src/routes/records.js` |
| VULN-03 | Endpoint `/debug` exposé | A02 - Security Misconfiguration | `src/app.js` |
| VULN-04 | Secret en dur | A04 - Cryptographic Failures (CWE-798)* | `src/config.js` |
| VULN-05 | Dépendance vulnérable (ejs 3.1.6) | A03 - Software Supply Chain Failures | `package.json` |
| VULN-06 | XSS stocké | A05 - Injection | `src/views/pages/record.ejs` |
| VULN-07 | Mass assignment (élévation de rôle) | A01 - Broken Access Control (CWE-915) | `src/routes/auth.js` |
| VULN-08 | En-têtes de sécurité manquants | A02 - Security Misconfiguration (CWE-693) | `src/app.js` |

\* CWE-798 (clé/secret codé en dur) se classe en **A04 - Cryptographic Failures** ou **A07 - Authentication Failures** selon le référentiel. À valider avec votre encadrant.

**Édition OWASP.** Ce mapping suit l'**OWASP Top 10:2025** (édition en vigueur, publiée en novembre 2025, finalisée début 2026). Changements notables par rapport à 2021 : la mauvaise configuration passe de A05 à **A02** ; les composants vulnérables deviennent **A03 - Software Supply Chain Failures** ; le SSRF est fusionné dans **A01**.

Les numéros de ligne bougent si vous modifiez le code : cherchez `VULN-` dans le dépôt pour les localiser.

---

## VULN-01 - Injection SQL (recherche de patients)
- **Où :** `src/routes/medecin.js` (route médecin `GET /medecin/patients?q=`).
- **Cause :** la saisie `q` est concaténée dans la chaîne SQL au lieu d'utiliser une requête paramétrée.
- **Impact :** lecture de toute la base (dont les hachages de mots de passe), contournement du filtre, éventuellement modification de données.
- **Démonstration (en local) :**
  1. Connectez-vous avec `medecin1@meditrack.test` / `Password123!`.
  2. Ouvrez *Patients* et saisissez : `x' OR '1'='1' --`
  3. Puis : `x' UNION SELECT id, mot_de_passe_hash, email FROM users --`
- **Preuve attendue :** la 1re saisie renvoie tous les patients malgré un nom incohérent ; la 2e affiche, à la place des noms, des chaînes commençant par `$2b$10$` (hachages bcrypt) et les e-mails des médecins.
- **Correction (`fixes/VULN-01.md`) :** `db.query("... AND nom ILIKE $1 ORDER BY nom", ['%' + q + '%'])`. Compléments : compte BDD à privilèges minimaux, validation de la longueur.

## VULN-02 - IDOR sur `GET /records/:id`
- **Où :** `src/routes/records.js`.
- **Cause :** la route vérifie seulement que l'utilisateur est connecté, pas que le dossier lui appartient.
- **Impact :** n'importe quel patient connecté lit les dossiers (diagnostics, ordonnances, notes) des autres en changeant l'identifiant.
- **Démonstration :**
  1. Connectez-vous avec `patient1@meditrack.test`, ouvrez *Dossier* puis un détail (ex. `/records/1`).
  2. Dans la barre d'adresse, remplacez l'identifiant par `/records/3`, `/records/7`…
- **Preuve attendue :** réponse 200 avec le nom et les données d'un autre patient. Après correction : 403/404.
- **Correction (`fixes/VULN-02.md`) :** autoriser seulement le propriétaire (`r.patient_id === req.user.id`) ou un médecin ayant un rendez-vous avec ce patient ; journaliser les refus.

## VULN-03 - Mauvaise configuration : `/debug`
- **Où :** `src/app.js`.
- **Cause :** un endpoint de diagnostic reste accessible sans authentification et renvoie `process.env` et une stack trace.
- **Impact :** fuite de `DATABASE_URL`, `JWT_SECRET`, chemins serveur ; un attaquant pourrait forger des JWT (rôle `medecin`).
- **Démonstration :** `curl http://localhost:3000/debug` (ou navigateur).
- **Preuve attendue :** JSON contenant `env.DATABASE_URL` et `env.JWT_SECRET`.
- **Correction (`fixes/VULN-03.md`) :** supprimer la route (ou l'exposer seulement hors production et derrière une authentification), changer les secrets compromis.

## VULN-04 - Secret exposé dans le code
- **Où :** `src/config.js` (utilisé dans `src/notify.js`).
- **Cause :** la clé factice `FAKE_API_KEY_DO_NOT_USE_123456` est écrite en dur et versionnée dans Git.
- **Impact :** toute personne ayant accès au dépôt (ou à son historique) obtient la clé ; la supprimer plus tard du code ne l'efface pas de l'historique.
- **Démonstration :** `grep -rn "FAKE_API_KEY" src/`. Un scanner de secrets (gitleaks, trufflehog) permet de la détecter automatiquement en CI.
- **Preuve attendue :** la clé apparaît dans le résultat de la recherche / du scanner.
- **Correction (`fixes/VULN-04.md`) :** lire la clé via `process.env.API_KEY`, la stocker dans un gestionnaire de secrets, la **révoquer et la remplacer** si elle était réelle.

## VULN-05 - Dépendance vulnérable : `ejs@3.1.6`
- **Où :** `package.json` (version volontairement épinglée).
- **Cause :** EJS 3.1.6 est touché par la **CVE-2022-29078** (injection de code côté serveur via l'option interne `outputFunctionName`, corrigée dans EJS 3.1.7). D'autres CVE plus récentes existent sur les anciennes versions 3.1.x : `npm audit` donne la liste à jour. Dans l'OWASP Top 10:2025, cette catégorie (anciennement « Vulnerable and Outdated Components ») est devenue **A03 - Software Supply Chain Failures**.
- **Impact :** potentiellement exécution de code à distance **si** l'application passe des données contrôlées par l'utilisateur (ex. `req.query`) directement comme options de `res.render`. **Ce n'est pas le cas dans MediTrack** : la faille est présente mais non exploitable en l'état. C'est un bon exemple pour expliquer la notion d'*atteignabilité* en analyse de composition logicielle (SCA).
- **Démonstration :** `npm install` puis `npm audit` (ou Trivy / Dependabot en CI).
- **Preuve attendue :** `npm audit` signale `ejs` avec la gravité et l'identifiant de l'avis (GHSA / CVE-2022-29078).
- **Correction (`fixes/VULN-05.md`) :** `npm install ejs@latest` (3.1.x récent), puis `npm audit` pour contrôle ; activer Dependabot/Renovate.

## VULN-06 - XSS stocké dans les notes
- **Où :** `src/views/pages/record.ejs` et `src/views/pages/doctor-patient.ejs` (affichage), écriture via `POST /records/:id/notes`.
- **Cause :** les notes sont affichées avec `<%- %>` (HTML non échappé) au lieu de `<%= %>`.
- **Impact :** exécution de JavaScript dans le navigateur du patient ou d'un autre médecin ouvrant le dossier (vol de données affichées, actions à sa place).
- **Démonstration :**
  1. Connecté en médecin, ouvrez un dossier (*Patients* → patient → *Ouvrir*), ajoutez la note : `<img src=x onerror=alert('XSS-demo')>`
  2. Connectez-vous en patient (propriétaire du dossier) et ouvrez ce dossier.
- **Preuve attendue :** une boîte `alert('XSS-demo')` s'affiche. (Le cookie JWT étant `httpOnly`, il n'est pas lisible par ce script ; l'impact se limite ici à ce qui est accessible dans la page.)
- **Correction (`fixes/VULN-06.md`) :** `<%= line %>` (échappement) + une politique CSP stricte (`script-src 'self'`). La CSP est fournie par le correctif de VULN-08 (helmet) : défense en profondeur.

## VULN-07 - Mass assignment (élévation de rôle à l'inscription)
- **Où :** `src/routes/auth.js` (route `POST /api/auth/register`).
- **Cause :** le rôle du nouveau compte est lu directement depuis le corps de la requête (`req.body.role`) et inséré tel quel, au lieu d'être forcé à `patient`.
- **Impact :** n'importe quel visiteur peut s'inscrire en `admin` ou `medecin` et accéder aux fonctions réservées (élévation de privilège, accès aux données de tous les patients).
- **Démonstration :**
  ```bash
  curl -s -H 'Content-Type: application/json' \
    -d '{"nom":"Pirate","email":"pirate@meditrack.test","password":"Password123!","confirm":"Password123!","role":"admin"}' \
    http://localhost:3000/api/auth/register
  ```
  Ou `bash scripts/exploit-demo.sh` (section VULN-07).
- **Preuve attendue :** la réponse renvoie `{"ok":true,"role":"admin"}` et le compte accède à `/admin` (HTTP 200). Après correction : le rôle vaut toujours `patient`.
- **Correction (`fixes/VULN-07.md`) :** forcer `const role = 'patient';` (ignorer `req.body.role`) ; ne créer les comptes médecin/secrétaire/admin que via l'espace administrateur. CWE-915.

## VULN-08 - En-têtes de sécurité manquants
- **Où :** `src/app.js` (aucun middleware `helmet`, aucun en-tête de sécurité positionné).
- **Cause :** l'application ne définit ni `Content-Security-Policy`, ni `X-Frame-Options`, ni `X-Content-Type-Options`, ni `Strict-Transport-Security`, et laisse fuiter `X-Powered-By`.
- **Impact :** clickjacking (pas de `X-Frame-Options`), sniffing de type MIME (pas de `X-Content-Type-Options`), et surtout **aucune CSP** pour restreindre l'exécution de scripts — ce qui laisse l'XSS stocké (VULN-06) s'exécuter sans entrave.
- **Démonstration :**
  ```bash
  curl -sD - -o /dev/null http://localhost:3000/ | grep -iE 'content-security-policy|x-frame-options|x-content-type-options|strict-transport-security'
  ```
  (aucune ligne sur `vulnerable`). Confirmé dynamiquement par **OWASP ZAP** (alerte « missing security headers / CSP »), et par `bash scripts/exploit-demo.sh` (section VULN-08).
- **Preuve attendue :** sur `vulnerable`, aucune de ces en-têtes ; après correction (helmet sur `main`), elles apparaissent et ZAP ne lève plus l'alerte.
- **Correction (`fixes/VULN-08.md`) :**
  ```js
  const helmet = require('helmet');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],              // bloque l'onerror de l'XSS (VULN-06)
        styleSrc: ["'self'", "'unsafe-inline'"], // les vues utilisent des styles inline
        imgSrc: ["'self'", "data:"],
      },
    },
  }));
  ```
  CWE-693 (Protection Mechanism Failure).