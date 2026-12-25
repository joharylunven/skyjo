# Jojo Arcade

Salle de jeux **à deux ou trois, à distance**, auto-hébergée sur un homelab. Jeux : **Skyjojo** (le jeu
des 12 cartes, à 2 ou 3), **Chavanames** (indices en équipe, à 2 ou 3), **Gibrouille** (dessins à deviner, à 2 ou 3), **Sushi maritime** (la bataille navale aux sushis), le **Minigolf** malgache et la **Pétanque à
Quiberon**. Chacun l'installe sur son iPhone comme une appli, choisit son jeu dans le
menu, et les scores, victoires et historiques sont conservés sur le serveur.

## Comment ça marche

```
iPhone A ──┐                       ┌── Node (server/) : arbitre des parties, profils, scores
           ├─ HTTPS + WebSocket ───┤      data/db.json : profils, parties, historique
iPhone B ──┘  (Tailscale Funnel)   └── public/ : accueil + un dossier par jeu (public/<jeu>/)
```

- **Le serveur est l'arbitre** : il fait tourner le moteur du jeu, valide chaque coup et n'envoie à
  chaque joueur que ce qu'il a le droit de voir. Personne n'a besoin de garder l'appli ouverte :
  on peut jouer chacun son tour, quand on veut ; la partie reprend là où elle en était.
- **Profils** : prénom, avatar et code PIN. La création d'un profil demande le code d'invitation
  (`INVITE_CODE`), donc personne d'autre ne peut s'inscrire même si l'adresse est publique.
- **Accueil** : parties en cours (« À toi ! »), choix du jeu et des options, bilan face à face par
  jeu, historique des parties.

## Skyjojo

157 cartes : -2 ×5, -1 ×10, 0 ×15, 1 à 12 ×10, plus **-4** ×1, **Œil 👁** ×4 et **Étoile ★** ×2.
Grille de 4 × 3 cartes cachées, on en retourne 2, la plus grande somme commence. À son tour :
piocher (puis échanger, ou défausser et retourner une carte) ou prendre la défausse (puis échanger).
Trois cartes identiques visibles dans une colonne disparaissent. Quand un joueur a tout retourné,
l'autre joue un dernier tour ; s'il n'a pas le score strictement le plus bas, son score positif est
doublé. Partie terminée au seuil choisi (100 par défaut) : le plus petit total gagne.

- **Œil 👁** (10 points) : le poser ou le retourner dans sa grille permet de regarder en secret une de
  ses cartes cachées (pastille visible pour soi seul). Il remplace les dix cartes 13 d'avant ; les
  parties commencées avec les 13 les gardent jusqu'au bout.
- **Étoile ★** : complète n'importe quelle colonne ; 20 points si elle reste en jeu.
- **Joker** (0 point, à cocher) : une fois par tour, avant de piocher, il échange sa place avec une
  autre carte de sa grille.
- Options au lancement : 2 ou 3 joueurs, seuil de fin, cartes spéciales. Double et Espion sont retirés
  (`retired` dans `config/addons.json` : chargés seulement pour finir les parties qui les utilisent). Cartes et couleurs : `public/skyjojo/config/` ; règles spéciales :
  `public/skyjojo/addons/` (voir [docs/ADDONS.md](docs/ADDONS.md)).

### À 3

- À la création : « 3 joueurs ». Avec deux adversaires choisis, la partie commence tout de suite ; sinon
  un **salon** s'ouvre, et son lien (le même pour tous) permet de prendre les places libres.
- La plus haute somme commence, tirage au sort entre ex æquo ; ensuite, celui qui a fermé la manche
  commence la suivante. Quand un joueur a tout retourné, les deux autres jouent encore un tour.
- **Chacun son tour, quand il veut** : comme à 2, pas besoin d'être connectés en même temps. Une
  notification prévient quand c'est à soi ; en revenant, on retrouve sa place et sa grille.
- Les parties à 3 sont comptées à part (« À plusieurs »), pas dans les face à face.

## Photos-réactions 📸

Des autocollants-photos peuvent surgir aux moments forts (colonne, carreau, plouf, défaite…) dans les
parties entre **deux profils choisis**, et nulle part ailleurs : jamais à trois, jamais avec quelqu'un d'autre.

- Les images et leur liste (`reactions.json`) sont dans `data/reactions/`, **hors de Git** et de l'image Docker.
  Le serveur (`server/reactions.js`) ne les donne qu'aux deux profils, session à l'appui.
- Ajouter une photo : un `.webp` détouré d'environ 470 px de haut dans ce dossier, et une ligne dans
  `reactions.json` (`id`, `who`, `moods`). Pas besoin de redémarrer.
- Humeurs : fier, attaque, moquerie, victoire, defaite, rate, touche, choc, miam, mefiant, attente, egalite.
- Quand elles surgissent et ce qu'elles disent : `public/shared/moments.js`. Affichage : `public/shared/reactions.js`.

## Chavanames 🕵️

Jeu d'indices **coopératif** à 2 ou 3, pensé pour le téléphone : 20 mots en grosses cases (4 × 5).
Chacun a sa **clé secrète** sur les mêmes mots : des verts à faire deviner et deux pièges 💀. À tour de
rôle, on donne un indice (un mot + un nombre) pour sa clé et les autres devinent. Il faut trouver les
12 verts, toutes clés confondues, avant de manquer d'indices (9, 8 ou 6 selon la difficulté).

- Vert : on continue ou on s'arrête. Neutre : le tour passe. Piège : perdu.
- Il faut toucher un mot **puis** valider. À 3, un mot n'est révélé que si les deux devineurs proposent
  le même (la proposition de l'autre s'affiche sur la case).
- L'indice est refusé s'il est sur la grille ou de la même famille. Pas besoin d'être connectés ensemble.
- Moteur : `public/chavanames/engine.js`, mots : `public/chavanames/words.js`.

## Gibrouille 🎨

L'un dessine au doigt en 60 secondes, les autres devinent. À 2 ou 3, chacun son tour, sans être connectés ensemble.

- Trois mots au choix (facile 10, moyen 15, tordu 20 points), un seul nouveau tirage par dessin.
- Le dessin se **rejoue trait par trait** pour qui devine plus tard ; si les deux sont là, il se voit **en direct**.
- Trouver rapporte moins avec le temps (−60 % en 90 s) et chaque indice coûte 20 %. L'auteur du dessin gagne les
  points du mot (à 3 : la moitié par personne qui trouve). Fautes de frappe et mots partiels gérés.
- À 3, un joueur en retard ne bloque pas les autres : il rattrape ses dessins.
- Fin de partie : la galerie, avec les mauvaises réponses et l'envoi de l'image.
- Moteur : `public/gibrouille/engine.js`. Direct : `server/ink.js`. Mots classiques : `server/games/gibrouille-mots.js`.
- **Mots à vous** : `data/gibrouille/mots.json` (hors de Git), relu à chaque nouvelle partie. Format :
  `{ "Thème 🏖️": { "1": ["Mot facile"], "2": ["Mot|autre réponse acceptée"], "3": ["Une expression tordue"] } }`

## Sushi maritime 🍣

La bataille navale de nos parties en vrai : les bateaux sont des sushis et ce qu'on touche, on le
mange. Chacun dresse son plateau en secret : **futomaki** (5), **rouleau de printemps** (4),
**california roll** (3), **maki saumon** (3), **nigiri** (2). On fait glisser une pièce au doigt
pour la déplacer, on la touche deux fois pour la tourner ; les pièces ne se touchent pas, même en
diagonale. Puis, à tour de rôle, on plante ses baguettes dans une case d'en face : rien dans
l'assiette, une bouchée (on découvre de quelle pièce), ou la pièce entière engloutie. Les baguettes
sont animées (elles pincent le morceau, piquent dedans, ou claquent dans le vide). Le premier qui
dévore tout le plateau d'en face gagne.

- Options : plateau **10 × 10** (5 pièces) ou **8 × 8** apéro rapide (sans futomaki) ; « chacun son
  tour » ou « miam : on reprend une bouchée ».
- Le serveur ne révèle jamais une pièce adverse avant qu'elle soit engloutie (tout le plateau
  apparaît en fin de partie). Moteur : `public/bataille/engine.js`, module serveur :
  `server/games/bataille.js` (l'identifiant interne reste `bataille`).

## Minigolf · Tour de Madagascar ⛳

Huit trous dessinés à la main, chacun dans un coin de Madagascar, avec décors animés (makis qui
remuent la queue et sautillent, caméléons qui changent de couleur et tirent la langue, zébus qui
broutent, ravenalas et cocotiers dans le vent, pirogue sur le fleuve, crocodiles, flamants,
papillons comètes) et le drapeau malgache sur chaque trou :

| # | Trou | Par | Particularité |
|---|------|-----|---------------|
| 1 | Allée des Baobabs (Morondava) | 2 | troncs de baobabs à contourner |
| 2 | Tsingy de Bemaraha | 3 | lames de calcaire en zigzag |
| 3 | Rizières d’Ambalavao | 3 | terrasses en pente, boue, rizière (eau) |
| 4 | Route Nationale 7 | 3 | charrettes à zébus qui traversent pendant le coup |
| 5 | Forêt de Ranomafana | 3 | parcours en L, tronc creux qui sert de raccourci |
| 6 | Fleuve Tsiribihina | 3 | traverser par le pont, sinon plouf |
| 7 | Plage de Nosy Be | 3 | bunkers de sable, cocotiers, piscine naturelle |
| 8 | Le Grand Baobab (Tuléar) | 4 | un baobab géant au milieu, pentes, barrière devant le trou |

- **Jouer** : poser le doigt n’importe où, tirer en arrière comme un lance-pierre (la longueur donne
  la puissance), relâcher. On joue chacun son tour sur le même trou ; eau = +1 coup et retour ;
  balle ramassée au bout de 6 coups (compte 7). Le meilleur du trou commence le suivant ; le plus
  petit total gagne.
- **Annuler un tir** (minigolf et pétanque) : ramener le doigt sur la balle ; un cercle rouge apparaît en
  s'en approchant, et relâcher dedans ne joue rien (`public/shared/aim.js`).
- **Parcours** : grand tour (8 trous), balade (4 au hasard) ou express (2 au hasard).
- **Contre un robot** : dans « Adversaire », choisir **Rakoto 🤖** (bon joueur, environ 16 coups sur
  le grand tour pour un par de 24) ou **Rakoto Champion 👑** (environ 11, presque imbattable).
  De près, il ne rate quasiment plus : il choisit le putt franc qui rentre même joué un peu de travers. Le robot essaie des milliers de coups avec le même simulateur que l'arbitre,
  préfère ceux qui marchent encore s'il les joue un peu de travers, puis tire avec une main qui
  tremble un peu (`server/golf-ai.js`, calcul dans un thread à part). Ses parties comptent dans les
  scores, face à face avec « Rakoto ».
- Le serveur simule chaque coup (`public/minigolf/engine.js`) et envoie la trajectoire, que les deux
  téléphones rejouent. Un test vérifie que chaque trou se finit en au plus son par avec un coup
  parfait (`tests/golf-solver.js`). Ajouter un trou : `public/minigolf/courses.js`.

## Pétanque à Quiberon 🍬

Boules en **chocolat** contre boules en **caramel**, et un cochonnet bonbon au caramel beurre salé.
Tête-à-tête, 3 boules chacun, partie en 13 (ou 7) points, sur quatre terrains de Quiberon :

| Terrain | Sol | Pièges |
|---------|-----|--------|
| La Grande Plage | sable (sable mouillé : roule mieux) | château de sable, seau |
| Le quai de Port Maria | pavés (ça roule loin) | casier à homards, bittes d’amarrage, flaque (boule noyée) |
| La Côte Sauvage | sable | galets et algues qui freinent, rochers |
| Les pontons de Port Haliguen | planches | annexe de bateau, table de crêperie, carré de sable |

- **Lancer** : poser le doigt, tirer en arrière, relâcher. Le petit halo montre où la boule
  retombe, le grand la zone où elle a de bonnes chances de s’arrêter (plus large quand on lance loin). **🎯 Pointer** (elle vole puis roule) ou **💥 Tirer** (elle frappe
  fort : carreau si elle prend la place de la boule visée).
- Règles de la pétanque : le lanceur du cochonnet joue la première boule, puis joue toujours celui
  qui n’a pas le point ; une boule hors du terrain est morte ; le gagnant de la mène marque une
  boule par boule mieux placée que la meilleure adverse et relance le cochonnet. 
- **Part d’incertitude** : la main tremble, la boule rebondit de travers et serpente selon le sol.
  Des gravillons 🪨, coquillages 🐚 (ils dévient) et brindilles 🌿 (elles freinent ou retiennent) sont semés
  à chaque mène ; une boule en l’air passe au-dessus. Tout est tiré au sort par le serveur, qui n’envoie
  jamais la graine du hasard. Réglages en haut de `public/petanque/engine.js` (`WOBBLE`, `BOUNCE`,
  `HAND`, `LENGTH`, `ROLL`) et dans `scatterDebris`.
- Annonces : biberon 🍼, carreau 💥, casquette 🧢, Fanny 💋… Décor animé : goélands qui picorent et
  s’envolent, baigneur en marinière qui prend des coups de soleil, cerf-volant, drapeau breton,
  voiliers, chalutier, phare de Port Maria, stands de caramels, crêpes et chocolats.
- Contre un robot : **Mamie Soizic 👵**, pointeuse redoutable qui sait aussi tirer
  (`server/petanque-ai.js`).

## En ligne et « on joue en live ? » ⚡

L'accueil montre qui a l'appli ouverte à l'écran (section « En ligne », pastilles vertes). Sur chaque partie en
cours dont l'adversaire est là, un bouton **⚡ Live** lui propose d'y jouer maintenant : une carte apparaît chez
lui ou elle, même au milieu d'un autre jeu (« J'arrive ! » / « Plus tard »). Si c'est accepté, les deux se retrouvent
dans la partie. Si l'autre y est déjà, le bouton devient **▶ Rejoindre**.

- « En ligne » = appli visible ; 5 s de battement pour ne pas clignoter en changeant de page.
- Une proposition expire au bout d'une minute. Si l'appli vient d'être fermée, elle part en notification.
- Tout est en mémoire (`server/live.js`, `public/shared/live.js`), rien n'est enregistré.

## Notifications « à toi de jouer »

Sur iPhone (iOS 16.4 ou plus), dans l'appli **ouverte depuis l'écran d'accueil** : carte « Être
prévenu·e quand c'est ton tour » → **Activer**, puis autoriser. Une notification de test arrive tout
de suite. Ensuite, on reçoit une notification quand l'autre a joué et que c'est notre tour, quand il
lance une partie, l'abandonne, ou quand la partie se termine — sauf si l'appli est déjà ouverte à
l'écran. Toucher la notification ouvre directement la partie ; la pastille de l'icône compte les
parties où c'est notre tour. Réglages (tester, désactiver) : avatar en haut à droite.

Côté serveur : Web Push standard (`server/push.js`, paquet `web-push`), clés VAPID créées au premier
démarrage et gardées dans `data/db.json`. `PUBLIC_URL` sert d'adresse de contact pour Apple/Google.

## Développer en local

```bash
npm install
```

```bash
npm run dev
```

Puis http://localhost:8080 (code d'invitation : `dev`). Pour jouer contre soi-même sur un seul
ordinateur, ouvrez un second onglet sur http://127.0.0.1:8080 : c'est une autre origine, donc une
autre session.

```bash
npm test
```

Les tests couvrent le moteur, les cartes spéciales, le serveur (profils, PIN, parties complètes via
WebSocket, vues filtrées, statistiques, redémarrage) et la PWA.

## Déployer sur le homelab

Sur le serveur (Docker et Tailscale installés) :

```bash
git clone https://github.com/joharylunven/skyjo.git ~/jojo-arcade
```

```bash
cd ~/jojo-arcade && cp .env.example .env && nano .env
```

```bash
docker compose up -d --build
```

Le service écoute sur `127.0.0.1:8090` (pas exposé sur le réseau local). Pour le publier en HTTPS :

```bash
sudo tailscale funnel --bg 8090
```

La première fois, Tailscale affiche un lien pour autoriser Funnel sur le tailnet. L'adresse publique
est `https://<nom-de-la-machine>.<tailnet>.ts.net/` (`tailscale funnel status` l'affiche).

Mettre à jour :

```bash
cd ~/jojo-arcade && git pull && docker compose up -d --build
```

Les données sont dans `~/jojo-arcade/data/db.json` (à sauvegarder avec le reste du homelab).

## Installer sur iPhone

1. Ouvrir l'adresse dans **Safari**.
2. Bouton **Partager** → **Sur l'écran d'accueil** → Ajouter.
3. Ouvrir l'appli depuis l'icône, puis créer son profil (prénom, avatar, PIN, code d'invitation).
   L'appli installée a son propre stockage : on se connecte une fois dedans.

## Ajouter un jeu

Un module serveur `server/games/<id>.js` (création, coups, vue par joueur, statut) et une interface
`public/<id>/`. Le menu, les profils, la connexion temps réel, l'historique et les statistiques sont
fournis par la salle. Guide : [docs/NOUVEAU-JEU.md](docs/NOUVEAU-JEU.md).
