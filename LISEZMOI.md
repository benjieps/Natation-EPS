# Natation EPS — mise en ligne sur Railway

Appli partagée par l'équipe EPS : test ASNS de 6e (diagnostic et fin de cycle), puis notation du cycle natation en couleurs (R, J, V, V+). Même fonctionnement qu'Aptitudes EPS : un code par établissement, un code administrateur, synchro automatique entre collègues et saisie possible hors ligne.

## Fichiers

| Fichier | Rôle |
|---|---|
| `server.js` | le serveur (API, codes, base de données) |
| `package.json` | indique à Railway quoi installer (`pg`) et comment démarrer |
| `index.html` | l'appli elle-même |
| `icon.svg` | le logo (onglet, écran d'accueil de l'iPad) |
| `manifest.webmanifest` | permet « Ajouter à l'écran d'accueil » |

Tu peux tout mettre à la racine du dépôt, à plat : le serveur trouve `index.html` à la racine ou dans `public/`.

## Mise en ligne

1. **GitHub** : crée un nouveau dépôt, par exemple `Natation-EPS`. **Add file → Upload files**, dépose les 5 fichiers, puis **Commit changes**.
2. **Railway** : ouvre le même projet qu'Aptitudes EPS → **+ New → GitHub Repo** → choisis `Natation-EPS`.
3. Dans le nouveau bloc, onglet **Variables**, ajoute :

| Variable | Valeur |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (écrit exactement comme ça, sans espace après le `$`) |
| `ADMIN_CODE` | ton code administrateur, connu de toi seul |
| `ACCESS_CODE` | le code de l'équipe de Païta, par exemple `PaitaNat-2027` |

   Valide chaque ligne avec le **✓**, puis **Apply changes**.
4. Onglet **Settings → Networking → Generate Domain** (port **8080** si Railway le demande).
5. Attends **ACTIVE**. Dans **View logs**, tu dois lire : « Natation EPS prête : 1 établissement(s) · code administrateur défini ».

**La base PostgreSQL d'Aptitudes EPS est réutilisée sans risque** : toutes les tables de cette appli commencent par `nat_`. Elles ne touchent à aucune donnée d'Aptitudes EPS.

## Ajouter un établissement

Connecte-toi avec le code administrateur : l'écran « Établissements » s'ouvre. En bas, « Créer un établissement » : nom, code de l'équipe (8 caractères minimum) et calendrier (Nouvelle-Calédonie ou Métropole). Donne ensuite l'adresse et le code aux collègues. Chaque collège ne voit que ses élèves et ses réglages.

## Utilisation

- **Classes** : colle une liste ou charge un CSV. Formats reconnus : export Pronote, export CSV d'Aptitudes EPS, lignes « 6A DUPONT Léa F » des cartes QR, ou simplement « DUPONT Léa ». Vérifie le sexe (F/G) de chaque élève : il est indispensable pour le barème du 25 m.
- **Test ASNS** : grille des 12 étapes, en phase diagnostique puis en fin de cycle. A/D marque un élève absent puis dispensé.
- **Cycle natation** :
  - **Groupes** : un élève à 12/12 au diagnostic passe automatiquement chez les nageurs. Le bouton « → » permet de le changer de groupe à la main.
  - **Non-nageurs** : on les évalue sur le parcours ASNS de fin de cycle et sur la grille de compétences.
  - **Nageurs** : on saisit le temps du 25 m crawl et du 25 m dos (en secondes ou au format 1:02,5 ; NT = non terminé) et on note la qualité de nage (équilibre, respiration, propulsion).
- **Bilan** : la couleur finale de chaque élève, la répartition de la classe, et les exports CSV et XLSX pour iDoceo.
- **Diplômes** : impression des attestations ASNS, 2 par page A4.
- **Réglages** :
  - **Barème** : les seuils du 25 m, différents pour les filles et les garçons.
  - **Qualité de nage** : on peut la noter ou non.
  - **Calcul du bilan** : la part de la performance (nageurs) et la part du parcours ASNS (non-nageurs).
  - **Compétences** : leurs intitulés et les attendus de chaque couleur.

  Tous ces réglages sont communs à l'établissement.

## Calcul des couleurs

Chaque couleur vaut un point : R 1, J 2, V 3, V+ 4. Le bilan est la moyenne pondérée, arrondie à la couleur la plus proche. Une moyenne de 2,5 donne V, une moyenne de 3,5 donne V+.

- **Nageurs** : la performance (moyenne crawl et dos) pèse 50 %, la qualité de nage 50 %. C'est réglable.
- **Non-nageurs** : le parcours ASNS de fin de cycle pèse 50 %, la moyenne des compétences 50 %. C'est réglable.

## Si ça bloque

- **Page blanche ou « Serveur injoignable »** : regarde la première ligne de **View logs**.
- **« Base de données injoignable »** : la variable `DATABASE_URL` est mal recopiée.
- **Badge « Hors ligne · n en attente »** : les saisies sont gardées sur la tablette et partent toutes seules au retour du réseau. Ne vide pas les données du navigateur tant que le badge n'est pas revenu à « ✓ Synchronisé ».
