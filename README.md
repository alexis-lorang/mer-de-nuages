# Cloud Chaser · mers de nuages des Vosges

Application web statique (HTML/JS, sans build) qui prévoit les mers de nuages sur 5 jours pour :
Donon, Rocher de Mutzig, Rocher de Dabo, Col du Valsberg, Château du Haut-Barr, Château de Lutzelbourg et Hohneck.

## Lancer

Le plus simple : double-cliquer sur **`Lancer le dashboard.command`**. Il démarre le serveur local et ouvre le navigateur.
La première fois, macOS peut demander une confirmation : clic droit → Ouvrir. Garder la fenêtre du Terminal ouverte tant qu’on utilise le dashboard.

Ou à la main :

```bash
python3 -m http.server 8765
```

Puis ouvrir http://localhost:8765. Un serveur est nécessaire, car les modules ES ne se chargent pas en `file://`.

## Interface

Application web pensée pour iPhone, au style d’iOS. Sur iPhone : Safari → Partager → « Sur l’écran d’accueil »
pour l’ouvrir en plein écran comme une app.

- **Accueil** : la meilleure chance à venir, puis une carte par lieu avec les 5 prochains jours : meilleure chance
  de la journée et icône du moment (lever ou coucher). Toucher un jour ouvre la page du lieu sur ce jour.
  Tirer vers le bas pour actualiser.
- **Page d’un lieu**, de haut en bas : choix du jour ; indice au lever et au coucher ; coupe illustrée (montagne,
  mer de nuages), au lever ou au coucher ; nuages par altitude au-dessus de la vallée de référence, sur la
  journée choisie ou en zoom sur le lever / le coucher (3 niveaux : quelques nuages, nuageux, couvert ; altitudes
  détaillées sous 3 km, jusqu’à 12 km) ;
  webcams proches ; météo du jour au sommet avec l’heure par heure (lever et coucher intercalés) ; tableau
  lever / coucher (météo, température, nuages en vallée, dessus des nuages, sommet, ciel au-dessus, inversion,
  vent, accord des modèles) ; le lieu et le lien vers meteoblue.
  Retour par le bouton « Lieux » flottant en bas, ou en glissant depuis le bord gauche (app installée).
  Rien d’interactif dans le haut de l’écran : en mode application, iOS floute la zone sous la barre d’état.
- **Aperçu 3D** (page d’un lieu) : disque de relief centré sur le sommet, assez grand pour contenir les villages de
  sa vallée (`data/preview/<lieu>/`), avec les sommets annotés et la couche prévue au lever ou au coucher (pilule comme
  pour la coupe). Glisser horizontalement fait tourner la caméra autour du sommet (à la souris, aussi verticalement) ;
  le bouton du coin ouvre la vue complète.
- **Vue 3D** : relief LiDAR HD IGN et orthophoto, à faire tourner
  (un doigt), zoomer et déplacer (deux doigts). La couche nuageuse est placée à la hauteur prévue au-dessus de
  plusieurs villages (calcul de l'indice), puis interpolée entre eux. Quatre zones (lieux ; villages) :
  **Bruche** (Donon, Rocher de Mutzig ; Grandfontaine, Rothau, Schirmeck, Wisches, Lutzelhouse, Urmatt),
  **Dabo, Geissfels et Valsberg** (Rocher de Dabo, Col du Valsberg, Geissfels repéré ; Dabo, Reinhardsmunster, Obersteigen),
  **Haut-Barr et Lutzelbourg** (Château du Haut-Barr, Château de Lutzelbourg ; Lutzelbourg, Saverne, Haegen, Otterswiller),
  **Hohneck** (Munster, Metzeral, Mittlach, Wildenstein, La Bresse, Gérardmer, Xonrupt-Longemer). Choix du jour et de l'heure (repères et boutons
  lever / coucher, éclairage selon la position du soleil) ; mode « Manuel » pour simuler une couche à une altitude donnée.
- **Réglages** (bouton à droite du grand titre) : modèle météo, apparence (automatique, clair ou sombre, mémorisée),
  dernière image de jour pour les webcams, actualisation.
- Chaque page a sa propre adresse (`#/lieu/donon/1` = Donon, demain), partageable.

Le météogramme meteoblue ne peut pas être intégré : leur page refuse l’affichage dans un autre site
(`X-Frame-Options: SAMEORIGIN`) et l’image seule demande une clé d’API meteoblue. Le graphique « Nuages par altitude »
reprend leur coupe des nuages à partir des niveaux de pression Open-Meteo (1000 → 200 hPa), interpolés en temps
et en altitude. Comparé à meteoblue sur Schirmeck et Sarrebourg : mêmes couches aux mêmes heures, les écarts
restants viennent des modèles (meteoblue utilise son propre mélange).

## Indice (0–100)

Calculé heure par heure à partir des profils verticaux (niveaux 1000 → 700 hPa) d’Open-Meteo,
modèles ICON (DWD) et AROME/ARPEGE (Météo-France), ou leur moyenne (« consensus »).
AROME/ARPEGE s’arrête vers le 5ᵉ jour : au-delà, l’indice repose sur ICON seul.
Si Open-Meteo ne répond pas (surcharge), l’app réessaie avec des pauses puis affiche les dernières prévisions en cache.

Pour chaque site, on teste plusieurs vallées de référence (plateau lorrain, Bruche, plaine d’Alsace, Mossig, Zorn…)
et on garde la meilleure :

| Facteur | Source |
|---|---|
| Nuages bas en vallée sous le sommet | couverture nuageuse aux niveaux de pression des 350 premiers mètres au-dessus du fond de vallée (une couche suspendue plus haut ne compte pas) + brouillard (visibilité), retenu seulement s’il dure plus d’une heure + brouillard déduit de l’air au sol (écart température / point de rosée sous ~2 °C, inversion juste au-dessus, vent faible), aussi tracé sur le graphique. Ces signaux d’humidité sont plafonnés à 30 % quand le modèle lui-même ne prévoit ni nuages bas (moins de 20 %) ni visibilité réduite (plus de 5 km) |
| Sommet hors du nuage | couverture interpolée à l’altitude du site |
| Ciel dégagé au-dessus | couverture des niveaux au-dessus + nuages moyens (nuages hauts légèrement pénalisants) |
| Inversion | T au-dessus du sommet − T dans la couche nuageuse |
| Vent faible | vent interpolé à l’altitude du site (pénalise au-delà de 25 km/h) |

L’indice retient le meilleur créneau entre 1 h avant et 2 h après le lever du soleil, et entre 2 h avant et 1 h après le coucher.
Les seuils et pondérations sont dans `js/forecast.js` (`scoreHour`). C’est une heuristique, à ajuster avec l’expérience du terrain.

## Fichiers

- `js/config.js` : sites, vallées de référence (calcul de l’indice), vallée(s) du graphique des nuages (`chart` :
  une seule = fixe, plusieurs = au choix dans la carte ; Dabo → Sarrebourg, Valsberg → Wasselonne,
  Donon → Grandfontaine ou Schirmeck, Mutzig → Lutzelhouse ou Schirmeck, Lutzelbourg → Lutzelbourg,
  Hohneck → Munster, La Bresse ou Gérardmer), webcams
- `js/forecast.js` : récupération Open-Meteo (cache 30 min) et calcul de l’indice
- `js/app.js` : interface (accueil, page lieu, navigation, réglages)
- `js/view3d.js` : vue 3D (Three.js chargé depuis jsDelivr, voir l'importmap de `index.html`) ; `js/l93.js` : projection Lambert 93
- `tools/build-terrain.mjs` : prépare le relief d'une vallée dans `data/<zone>/` (`node tools/build-terrain.mjs bruche`,
  ImageMagick requis). Emprise, pas de grille et taille de l'image dans `AREAS` ; vallées 3D et villages dans `VIEWS3D` (`js/config.js`)
  ; `node tools/build-terrain.mjs preview all` prépare les disques des aperçus (`data/preview/<lieu>/`, rayon : village le
  plus éloigné de la vue + 2 km). Derrière un proxy : `NODE_USE_ENV_PROXY=1`
- `js/scene.js` : illustration animée (montagne, mer de nuages, ciel)
- `js/icons.js` : icônes SVG
- `icon.svg` : source de l’icône ; `apple-touch-icon.png` (180 px, écran d’accueil iOS) et `icon-192.png` en sont rendus avec QuickLook (`qlmanage -t -s 1024 icon.svg`, puis `magick … -resize`). Pas de manifeste : iOS y choisissait une icône qu’il n’affichait pas.
