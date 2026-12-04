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
- **Mer de nuages sur la webcam** (page du Hohneck) : le panorama de la webcam de l'hôtel du Hohneck
  (webcam-hd.com, archives depuis octobre 2025, une image toutes les 30 min), calé sur le relief. On choisit le jour et
  l'heure, puis on fait glisser l'altitude : les reliefs vus plus bas sont voilés et un liseré jaune marque leur bord.
  Quand le liseré suit le bord des nuages, l'altitude affichée est celle du dessus de la mer de nuages (toucher l'image
  donne l'altitude du relief à cet endroit). « Enregistrer » garde la mesure sur l'appareil avec la prévision du moment
  (couche au-dessus de Munster, indice), pour comparer ; seuls les jours encore dans les prévisions ont une comparaison.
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
et on garde la meilleure.

**Dessus de la mer de nuages** : base de l’inversion = premier niveau au-dessus du fond de vallée (sous 2200 m) où
la température baisse de moins de 2 °C/km vers le niveau suivant ; le dessus des nuages est 205 m plus haut. Les modèles
mettent le nuage trop bas (ou pas du tout), mais placent bien l’inversion qui le coiffe. Vérifié sur trois webcams
(Hohneck, Champ du Feu, Grand Brézouard) : biais ~0 (contre −125 à −190 m avant), écart médian 40 à 150 m. Utilisé
pour la page d’un lieu, la coupe et la vue 3D. Quand les modèles diffèrent, chaque village prend la couche du modèle
qui la voit le plus sûrement (pas la moyenne d’une couche à 500 m et d’une autre à 1 700 m). L’altitude affichée
(schéma, tableau, vue 3D) est la même partout : celle de la couche au droit du sommet, interpolée entre les villages
de la vue 3D comme la surface nuageuse (inverse du carré de la distance).

**Indice** : probabilité (régression logistique calée sur ~790 matins observés aux webcams du Hohneck et du
Champ du Feu, avec l’agrégation de l’app : meilleure vallée par modèle, puis consensus où le modèle le plus favorable compte double) :

| Facteur | Effet |
|---|---|
| Écart température / point de rosée à 2 m en vallée | air sec → moins de chances |
| Humidité maximale entre le fond de vallée et la base de l’inversion | humide → plus de chances |
| Couverture nuageuse au sommet | sommet dans le nuage → moins |
| Inversion : T au-dessus du sommet − T à la base | forte → plus |
| Vent au sommet | fort → moins |
| Altitude du sommet − dessus prévu | sommet bien au-dessus → plus |

Validation (matins avec observation webcam) : jours de mer, indice médian 91 (Champ du Feu) et 95 (Hohneck), toujours
≥ 50 ; matins dans le brouillard, médiane ~10. Les matins « dégagés » pour la webcam dépassent 50 une fois sur quatre
à une fois sur trois, mais vus à l’œil ce sont presque toujours des mers de nuages sur la plaine d’Alsace (à l’horizon), que la
mesure automatique ne compte pas. Au Champ du Feu, en revanche, sur 67 matins « dégagés » ou « brouillard » à 50 ou
plus vérifiés à l'œil : une dizaine de mers manquées par la mesure, 8 sommets dans le brouillard (dessus sous-estimé)
et ~45 sans mer visible, le plus souvent quand ICON seul voit une couche mince (dessus vers 550–650 m) dans la Bruche.
Au Donon, un indice ≥ 80 est une vraie mer une fois sur deux environ. Les nuits ne sont pas dans le calage.

L’indice retient le meilleur créneau entre 1 h avant et 2 h après le lever du soleil, et entre 2 h avant et 1 h après le coucher.
Coefficients dans `js/forecast.js` (`SEA_SITE`, `SEA_VALLEY`, `stableBase`).

## Fichiers

- `js/config.js` : sites, vallées de référence (calcul de l’indice), vallée(s) du graphique des nuages (`chart` :
  une seule = fixe, plusieurs = au choix dans la carte ; Dabo → Sarrebourg, Valsberg → Wasselonne,
  Donon → Grandfontaine ou Schirmeck, Mutzig → Lutzelhouse ou Schirmeck, Lutzelbourg → Lutzelbourg,
  Hohneck → Munster, La Bresse ou Gérardmer), webcams
- `js/forecast.js` : récupération Open-Meteo (cache 30 min) et calcul de l’indice
- `js/app.js` : interface (accueil, page lieu, navigation, réglages)
- `js/view3d.js` : vue 3D (Three.js chargé depuis jsDelivr, voir l'importmap de `index.html`) ; `js/l93.js` : projection Lambert 93
- `js/webcam.js` : webcam du sommet (archives, carte des altitudes, voile, observations) ; `SUMMIT_CAMS` dans `js/config.js`
- `tools/webcam-calibration.py` : calage de la webcam sur le relief et carte `data/hohneck/webcam-alt.bin` (altitude du
  relief vu dans chaque case de 5 × 5 pixels du panorama) ; `python3 tools/webcam-calibration.py hohneck [--fit|--search]`
  (numpy, scipy, pillow). La ligne de crête de l'image est ajustée à celle du relief IGN (écart médian ~1 px), la position
  de la caméra est choisie pour que les crêtes proches tombent sur les contours de l'image
- `tools/webcam-measure.py` : mesure automatique sur les archives de la webcam (chaque matin, une image par heure) :
  blancheur du relief selon l'altitude qu'il montre, une mer de nuages donne une marche nette à son dessus.
  Résultats dans `data/hohneck/webcam-measures.jsonl` (sommet dans le brouillard, dégagé, mer et son altitude).
  La brume à contre-jour, un objectif mouillé ou givré et les jours où la caméra montre une autre vue trompent la mesure :
  les jours candidats sont vérifiés à l'œil. `data/hohneck/webcam-seas.json` : les 14 jours confirmés d'octobre 2025
  à décembre 2026, avec la prévision archivée (Open-Meteo) passée dans `forecast.js`. Bilan avant le recalage décrit dans « Indice » : le dessus prévu était trop
  bas (médiane −190 m en consensus, −300 m ICON, −140 m AROME, écart moyen ~300 m) et une mer sur deux n'atteint pas
  l'indice 40 ; l'indice reste faible les matins dégagés ou dans le brouillard (médianes 0 et 7)
- `tools/webcam-perspective.py` : même méthode pour des webcams classiques (sténopé + distorsion) :
  - Champ du Feu (chalet, Skaping, archives depuis le 25/11/2025, toutes les 30 min) : calée sur le Donon, le Petit Donon
    et la crête du Rocher de Mutzig, mesure dans la trouée vers la Bruche (500–960 m). `data/bruche/webcam-champdufeu-*` :
    3283 images mesurées, 21 jours de mer confirmés à l'œil. Bilan sur 78 images : dessus prévu trop bas au-dessus de
    Schirmeck, médiane +115 m observé − prévu en consensus (+90 m ICON, +175 m AROME, écart moyen ~170 m), même jour
    à jour que le Hohneck (18/01 : 800–840 m vus, 710 m prévus) ; indice Donon ≥ 40 sur 43 % des images de mer seulement
  - Grand Brézouard (Holfuy 898 = Windy « Fréland - Sud Ouest »), vers la haute vallée de la Weiss : pas d'archives
    (Holfuy garde le jour, Windy une image par jour sur 30 jours). `data/weiss/webcam-brezouard-*` : 6 mers en
    novembre–décembre 2026, dessus prévu trop bas de 100 à 250 m sur 4 d'entre elles, souvent avec une couverture prévue
    faible
- `tools/build-terrain.mjs` : prépare le relief d'une vallée dans `data/<zone>/` (`node tools/build-terrain.mjs bruche`,
  ImageMagick requis). Emprise, pas de grille et taille de l'image dans `AREAS` ; vallées 3D et villages dans `VIEWS3D` (`js/config.js`)
  ; `node tools/build-terrain.mjs preview all` prépare les disques des aperçus (`data/preview/<lieu>/`, rayon : village le
  plus éloigné de la vue + 2 km). Derrière un proxy : `NODE_USE_ENV_PROXY=1`
- `js/scene.js` : illustration animée (montagne, mer de nuages, ciel)
- `js/icons.js` : icônes SVG
- `icon.svg` : source de l’icône ; `apple-touch-icon.png` (180 px, écran d’accueil iOS) et `icon-192.png` en sont rendus avec QuickLook (`qlmanage -t -s 1024 icon.svg`, puis `magick … -resize`). Pas de manifeste : iOS y choisissait une icône qu’il n’affichait pas.
