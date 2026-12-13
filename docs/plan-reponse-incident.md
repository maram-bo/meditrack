# Plan de réponse à incident — MediTrack

> **Objet.** Procédure de réponse aux incidents de sécurité de MediTrack, **déroulée**
> sur une attaque réelle rejouée (force brute sur l'authentification). Répond à
> l'exigence 4.7 du cahier des charges.
>
> **Périmètre.** Application MediTrack déployée (Docker Compose / Kubernetes) et sa
> chaîne d'observation (Prometheus, Alertmanager, Grafana). Tests offensifs
> **uniquement** sur l'instance locale de l'équipe.

## 1. Rôles et prérequis

| Rôle | Responsabilité |
|------|----------------|
| Astreinte sécurité | Reçoit l'alerte, qualifie, décide du confinement |
| Responsable application | Applique les correctifs, redéploie |
| Référent projet / enseignant | Information, validation des actions majeures |

**Outils de détection en place :**
- Métriques `http_requests_total{method,route,status}` exposées sur `/metrics`.
- Alertes Prometheus : `ForceBruteConnexion`, `AccesRefusesEnRafale`, `MediTrackAppDown`, `PostgreSQLDown`, `HighCPUUsage`.
- **Journaux structurés JSON** avec **identifiant de corrélation** (`correlationId`) par requête, **sans donnée personnelle** (l'e-mail est remplacé par un condensé `emailHash`).
- Tableau de bord Grafana « MediTrack sécurité ».

## 2. Les phases de la réponse

| Phase | But | Actions MediTrack |
|-------|-----|-------------------|
| **1. Préparation** | Être prêt à détecter et réagir | Métriques + alertes + logs corrélés + dashboards déjà en place |
| **2. Détection** | Repérer l'incident | Alerte Prometheus déclenchée → Alertmanager → notification |
| **3. Analyse / qualification** | Comprendre l'attaque | Lire les logs par `correlationId`, identifier compte/IP ciblés, mesurer l'ampleur |
| **4. Confinement** | Stopper la propagation | Limiter le débit, bloquer l'IP, verrouiller le compte visé, révoquer les sessions |
| **5. Éradication** | Supprimer la cause | Corriger la faille (ex. absence de limitation de débit), redéployer |
| **6. Récupération** | Revenir à la normale | Vérifier que l'alerte retombe, surveiller une éventuelle reprise |
| **7. Retour d'expérience** | Apprendre | Documenter, ajouter des contrôles, mettre à jour ce plan |

## 3. Déroulé sur une attaque réelle (force brute sur la connexion)

### Phase 2 — Détection
L'attaque (30 tentatives de connexion erronées sur `medecin1` en ~30 s) est rejouée par `scripts/simulation-attaque.sh`. En moins de 30 secondes, l'alerte se déclenche :

- Règle : `sum(increase(http_requests_total{route="/api/auth/login", status="401"}[2m])) > 10`
- Alerte : **`ForceBruteConnexion`** (severity `critical`) → visible dans Prometheus (`/alerts`, état *firing*) et routée vers Alertmanager.

Vérification :
```bash
curl -s "http://localhost:9090/api/v1/alerts" | grep -o '"alertname":"ForceBruteConnexion"[^}]*"state":"[a-z]*"'
```

### Phase 3 — Analyse / qualification
On caractérise l'attaque **sans exposer de données personnelles**, grâce aux journaux structurés :

```bash
# Événements d'échec de connexion (compte ciblé via emailHash, IP source, correlationId)
docker compose logs app | grep '"event":"login_failed"' | tail -20
```
On lit : le même `emailHash` (= un seul compte visé), une IP source constante, et autant de `correlationId` distincts que de tentatives. L'`correlationId` permet de retrouver, pour chaque tentative, l'ensemble de la requête dans les journaux.

Décision : il s'agit d'une **attaque par force brute ciblée**, non d'une erreur utilisateur (volume et régularité).

### Phase 4 — Confinement (mesures)
Par ordre de rapidité :
1. **Bloquer l'IP source** au niveau du reverse proxy / NetworkPolicy.
2. **Verrouiller temporairement le compte visé** (identifié par son `emailHash`).
3. **Révoquer les sessions** en invalidant le secret JWT si une compromission est suspectée.
4. **Activer/renforcer la limitation de débit** sur `/api/auth/login`.

> État actuel : le blocage IP et le verrouillage sont des **procédures manuelles** ;
> la **limitation de débit applicative** est la principale amélioration à intégrer
> (voir Phase 7).

### Phase 5 — Éradication
Cause racine : **absence de limitation de débit** sur l'authentification. Correctif : ajouter un *rate limiter* (ex. `express-rate-limit`) sur `/api/auth/login` (p. ex. 5 tentatives / 15 min / IP), puis reconstruire et redéployer l'image par la chaîne CI/CD (qui bloque si une faille critique est réintroduite).

### Phase 6 — Récupération
- Confirmer que `ForceBruteConnexion` **retombe** (plus de *firing*) une fois l'attaque stoppée et le correctif en place.
- Surveiller 24 h une éventuelle reprise depuis une autre IP.
- Vérifier la disponibilité (`MediTrackAppDown` inactif, `/health` = `ok`).

### Phase 7 — Retour d'expérience
- **Ajouter la limitation de débit** (éradication définitive).
- Compléter la détection : alerte sur **force brute distribuée** (plusieurs IP, même `emailHash`).
- Conserver les preuves : export des journaux filtrés par `correlationId`, capture de l'alerte *firing*, capture du tableau Grafana.
- Mettre à jour ce plan.

## 4. Second scénario détectable — IDOR (accès à des dossiers d'autrui)
Sur la version corrigée, les tentatives d'accès à des dossiers non autorisés renvoient des `403`. L'alerte **`AccesRefusesEnRafale`** (`increase(http_requests_total{status="403"}[1m]) > 5`) signale une rafale de refus. Le même déroulé s'applique (détection → analyse par `correlationId` → confinement du compte/IP).

> Limite honnête : avec un jeu de données de test réduit (peu de dossiers), le seuil
> de 5 refus n'est pas toujours atteint ; en production, avec de vrais volumes, cette
> alerte devient pertinente.

## 5. Références
- Règles d'alerte : `monitoring/alert_rules.yml`
- Journalisation : `src/log.js` (fonction `logEvent`, `correlationId`)
- Simulation d'attaque : `scripts/simulation-attaque.sh`
- Supervision : Prometheus `:9090`, Alertmanager `:9093`, Grafana `:3001`
- Inspiré du cycle de réponse à incident NIST SP 800-61.