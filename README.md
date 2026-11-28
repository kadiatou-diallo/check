# API Gestion des chèques — Backend (Express + Prisma + Neon)

Node.js 20+, Express 4, Prisma 6, PostgreSQL (Neon), JWT, déploiement Vercel. **Aucun cron** : statuts, statistiques et notifications d'échéance sont calculés à chaque requête à partir de la date du jour (`Africa/Dakar`).

## 1. Installation locale

```bash
unzip cheques-backend.zip && cd cheques-backend
npm install                 # lance aussi `prisma generate`
cp .env.example .env        # puis renseigner les variables (voir §2)
```

## 2. Neon + variables d'environnement

1. Créer un projet sur https://console.neon.tech.
2. Dans *Connection details* : copier l'URL **pooled** (host avec `-pooler`) → `DATABASE_URL`, et l'URL **directe** → `DIRECT_URL`.
3. Générer le secret JWT :
   `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` → `JWT_ACCESS_SECRET`.
4. `CORS_ORIGINS` = domaine Cloudflare Pages (ex. `https://mon-app.pages.dev`) + `http://localhost:5173`.

## 3. Migrations Prisma

```bash
npx prisma migrate dev --name init                       # crée les tables + dossier prisma/migrations
npx prisma migrate dev --create-only --name constraints  # crée une migration vide
```
Ouvrir la migration `..._constraints/migration.sql` et y coller le contenu de `prisma/sql/constraints.sql` (CHECK : montant > 0, 0 ≤ payé ≤ montant), puis :
```bash
npx prisma migrate dev                                   # applique
```
Versionner `prisma/migrations/`. En production : `npm run db:deploy` (à lancer depuis votre poste ou la CI, pas pendant le build Vercel).

## 4. Premier administrateur (aucune inscription publique)

```bash
npm run create-admin
# ou : npm run create-admin -- --email=admin@exemple.com --firstName=Awa --lastName=Diop
```
Le script refuse de s'exécuter si un administrateur principal existe déjà. Les autres comptes se créent via `POST /users`.

## 5. Lancer et tester

```bash
npm run dev                 # http://localhost:4000/api/v1/health?db=1
npm test                    # 27 tests unitaires (dates, statuts, notifications, permissions, validation)
```

Essai rapide :
```bash
curl -s -X POST localhost:4000/api/v1/auth/login -H 'content-type: application/json' \
  -d '{"email":"admin@exemple.com","password":"VotreMotDePasse1"}'
# puis : -H "Authorization: Bearer <accessToken>"
```

## 6. Déploiement Vercel

1. Pousser le dossier sur GitHub, importer le projet dans Vercel (preset **Other**, racine = ce dossier).
2. Ajouter les variables de `.env.example` (Production) ; `NODE_ENV=production`.
3. Déployer. `vercel.json` réécrit toutes les routes vers `api/index.js` ; `vercel-build` génère le client Prisma.
4. Appliquer les migrations sur Neon : `npm run db:deploy` (avec `DATABASE_URL`/`DIRECT_URL` de production), puis `npm run create-admin`.
5. URL à donner au frontend (`VITE_API_URL`) : `https://<projet>.vercel.app/api/v1`.

## 7. Conventions de l'API

Base : `/api/v1`. Succès : `{ data, meta? }`. Erreur : `{ error: { code, message, details? } }` (422 = validation, 401 = non authentifié, 403 = permission, 409 = conflit). Montants : **chaînes** décimales (`"125000.00"`). Dates : `AAAA-MM-JJ`.

**Auth** : `POST /auth/login` → `accessToken` (15 min) + `refreshToken` (rotation à chaque `POST /auth/refresh`). Envoyer `Authorization: Bearer <accessToken>`. Si `user.mustChangePassword` est vrai, seul `POST /auth/change-password` (et `/auth/me`, `/auth/logout`) est accessible.

| Module | Routes |
|---|---|
| Auth | `POST /auth/login` · `/refresh` · `/logout` · `/change-password` · `GET/PATCH /auth/me` |
| Utilisateurs | `GET/POST /users` · `GET/PATCH /users/:id` · `PATCH /users/:id/role` · `PATCH /users/:id/permissions` · `POST /users/:id/deactivate` · `/reactivate` · `/reset-password` · `GET /users/permissions` |
| Clients | `GET/POST /clients` · `GET/PATCH /clients/:id` (fiche + stats + historique) · `POST /clients/:id/archive` · `/unarchive` |
| Banques | `GET/POST /banks` · `GET/PATCH /banks/:id` · `POST /banks/:id/archive` · `/unarchive` |
| Chèques | `GET/POST /cheques` · `GET/PATCH /cheques/:id` · `GET /cheques/:id/history` · `POST /cheques/:id/archive` · `/unarchive` · `/cancel` · `/reactivate` |
| Paiements | `POST /cheques/:id/payments` (JSON ou multipart, champ `proof`) · `GET /payments` · `POST /payments/:id/cancel` |
| Documents | `POST /cheques/:id/documents` (champ `file`) · `GET /documents/:id/download` · `DELETE /documents/:id` |
| Notifications | `GET /notifications?category=&priority=&unread=true` · `GET /notifications/unread-count` · `POST /notifications/read {keys}` · `POST /notifications/read-all` |
| Tableau de bord | `GET /dashboard` (cartes, listes, graphiques, notifications récentes) |
| Calendrier | `GET /calendar?from=&to=` (≤ 93 jours ; le front gère mois/semaine/jour) |
| Rapports | `GET /reports?period=daily\|weekly\|monthly\|yearly\|custom&date=&clientId=&bankId=&status=` · `GET /reports/export?format=pdf\|xlsx&...` |
| Divers | `GET /activity` · `GET/PUT /settings` · `GET /search?q=` · `GET /health?db=1` |

Filtres de `GET /cheques` : `search, status, clientId, bankId, dueFrom, dueTo, minAmount, maxAmount, archived=true|false|all, sortBy, order, page, limit`.

**Marquer comme payé** : `POST /cheques/:id/payments` avec `{ "confirm": true, "full": true }` (solde) ou `{ "confirm": true, "amount": "50000", "paidAt": "2026-11-26", "bankReference": "…" }` (partiel). `confirm: true` est obligatoire (la modale de confirmation est côté React).

## 8. Règles métier clés

- **Statuts dynamiques** (jamais stockés) : `EN_ATTENTE` (> 7 j), `ECHEANCE_PROCHE` (4–7 j), `ECHEANCE_IMMINENTE` (1–3 j), `A_PAYER_AUJOURD_HUI`, `EN_RETARD`, `PAYE`, `PARTIELLEMENT_PAYE`, `ANNULE`. Jours calendaires, fuseau `Africa/Dakar`. Un chèque partiellement payé dont l'échéance est dépassée garde le statut `PARTIELLEMENT_PAYE` avec `isOverdue: true` (et compte dans « en retard » du tableau de bord).
- **Notifications** : celles d'échéance sont calculées à la volée (clé stable `due:TYPE:chequeId:échéance` → pas de doublon ; une échéance modifiée génère un nouveau rappel). Celles des opérations (création, paiement, modification…) sont persistées avec une clé unique. L'état « lu » est par utilisateur.
- **Paiements** : transaction Prisma + verrou de ligne (`SELECT … FOR UPDATE`) ; jamais de « payé » automatique à l'échéance ; annulation d'un paiement possible (historisée).
- **Comptes** : seul l'administrateur principal crée/promeut des administrateurs et change les rôles ; personne ne modifie son propre rôle, ses permissions ou son activation ; le compte principal est protégé. Les permissions réservées aux admins (`users:manage`, `payments:create`…) ne sont jamais attribuables à un assistant.
- **Documents** : stockés en base (le disque Vercel est éphémère), types PDF/JPG/PNG/WEBP vérifiés par signature, 4 Mo max (limite Vercel), téléchargement uniquement authentifié.

## 9. Limites connues de cette version

- Limiteur de débit en mémoire (par instance serverless) : suffisant pour une v1 ; passer à Upstash/Redis pour un blocage strict.
- Tableau de bord et notifications : jusqu'à 500 chèques ouverts proches/en retard pris en compte pour les notifications d'échéance.
- Rapports : 5 000 lignes maximum par rapport/export.
