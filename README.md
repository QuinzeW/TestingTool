# TestingTool

Interface de test avec capture de l’écran et du microphone, réalisée sans
dépendance de build. L’URL du site testé se configure dans `public/config.json`.
Le microphone est capturé en mono avec les traitements automatiques du navigateur
désactivés. Un gain adaptatif plafonné et une compression légère sont appliqués
via Web Audio ; la jauge affiche le niveau après traitement.
Les consignes, le nom du testeur et l’envoi des enregistrements se configurent
également depuis le widget.

`public/config.json` accepte `targetUrl`, `workerUrl` et `tasks` (un tableau de
chaînes). Le testeur doit saisir son nom avant de démarrer. La session reste en
mémoire tant que la page n’est pas rechargée ou fermée ; le bouton permet de
reprendre après un arrêt avec le même identifiant, horodatage et compteur de
morceaux. L’enregistreur finalise chaque morceau WebM par un arrêt propre de
l’instance MediaRecorder, puis redémarre immédiatement une instance sur le même
flux de capture ; chaque morceau dure 60 secondes. Chaque requête
multipart envoie uniquement le morceau concerné, strictement dans l’ordre, à
`VITE_UPLOAD_ENDPOINT` (ou au `workerUrl` de configuration en mode statique).
Le compteur de durée cumule les segments enregistrés sans inclure les pauses.
Les morceaux sont envoyés séquentiellement avec quatre tentatives au plus
(délais de 2, 4 et 8 secondes). Les erreurs réseau sont journalisées avec
l’identifiant de session, l’index du morceau et son nom pour permettre de
distinguer une coupure réelle d’une réponse interrompue après réception. Si le
navigateur bloque la réponse pour des raisons CORS, un envoi de secours opaque
est effectué une fois ; le résultat opaque est journalisé dans la console sans
afficher de fausse erreur, et aucun autre renvoi automatique n’est fait pour ce
morceau. Le Worker déduplique les requêtes reçues à partir du nom du morceau
dans le dossier de session. Pour lire les confirmations normalement, son
origine doit être autorisée dans `ALLOWED_ORIGINS`.
Les champs comprennent `filename`, `partFilename`, `testerName`, `timestamp`,
`sessionId`, `chunkIndex`, `isFinal` et `file`. Les transferts continuent en
arrière-plan après l’arrêt et ne bloquent pas la reprise. Les vidéos sont
envoyées vers Google Drive via le Worker
configuré ; aucun fichier WebM n’est téléchargé localement après l’arrêt. En cas
d’échec, l’erreur est affichée et il faut vérifier Drive avant tout nouvel envoi.
Les cases des consignes restent locales au navigateur.

## Lancer l’application

Servez le dossier en HTTPS ou sur `localhost`, puis ouvrez `index.html`.
Choisissez d’abord un microphone dans le sélecteur « Micro* » ; si le navigateur
ne révèle pas tous les périphériques, utilisez « Afficher les micros » et
autorisez l’accès. Cliquez ensuite sur « Lancer l’enregistrement » et
choisissez un écran entier, une fenêtre ou un onglet dans le sélecteur natif du
navigateur. À l’arrêt, le flux du microphone est libéré, mais son choix est
mémorisé et réutilisé à la reprise ; l’écran reste partagé tant que le partage
natif est actif. Un rechargement de la page demande à nouveau les choix.
Arrêtez l’enregistrement
avec le bouton ou depuis l’interface native de partage d’écran ; les morceaux
WebM sont envoyés vers Google Drive via le Worker configuré. Le bouton
« Reprendre l’enregistrement » continue la même session tant que cette page reste
ouverte. Si le partage d’écran a été arrêté, le sélecteur natif s’ouvre à la
reprise : choisissez l’onglet, la fenêtre ou l’écran complet à capturer ; ne
partagez pas la fenêtre flottante elle-même. Pendant la pause, seul le flux
d’écran reste actif ; les flux sont libérés à la fermeture ou au rechargement de
la page. La capture demande idéalement
1280 × 720 à 24 images/s (30 maximum). Depuis la fenêtre flottante, le sélecteur
de partage est demandé par la fenêtre principale. En cas d’échec de l’envoi,
l’erreur est affichée.

Certains sites bloquent leur intégration dans une iframe. Le bouton « Ouvrir le
site dans un nouvel onglet » permet alors d’accéder au site cible sans quitter
l’enregistreur. Si nécessaire, le lien « Le site ne s’affiche pas ? », placé à
droite du titre « Consignes », ouvre une aide centrée avec un accès direct à
l’URL configurée. Le bouton
« Mode fenêtre flottante » ouvre une petite fenêtre contenant le nom du testeur,
les consignes et les commandes d’enregistrement. L’onglet principal
reste la source de vérité pour l’enregistrement, les flux et le chronomètre ; le
widget affiche leur état synchronisé. Tant que le widget est ouvert, le module
principal est remplacé par un avis avec des actions pour ramener le widget au
premier plan ou le fermer ; le volet reste repliable depuis le bouton en haut à
droite. Quand le volet est replié pendant un enregistrement, un indicateur
compact affiche le microphone, son niveau sonore et le compteur. La fermeture
du widget restaure immédiatement le module et son état courant dans l’onglet
principal. Si vous naviguez entre plusieurs onglets ou fenêtres,
partagez l’écran entier ou une fenêtre qui contient le site et le widget, et
gardez le partage actif pendant le test.

## Administration

Ouvrez directement `admin.html` pour accéder à la page d’administration, protégée
par le code `1234` par défaut. Si l’application est compilée avec Vite, la
variable `VITE_BACKOFFICE_PIN` permet de définir un autre code. Ce code protège
seulement l’interface : dans une application statique, il ne constitue pas un
contrôle d’accès sécurisé.

La page permet de modifier l’URL cible et les consignes ; les changements sont
enregistrés dans le stockage local du navigateur, qui a priorité sur
`public/config.json`, et sont répercutés dans les pages de test déjà ouvertes.
Le bouton d’export télécharge la configuration courante sous forme de
`config.json`.

Les morceaux transmis sont nommés
`<testeur>_YYYY-MM-DD_HH-mm-ss_part-0000.webm`,
`<testeur>_YYYY-MM-DD_HH-mm-ss_part-0001.webm`, etc. Dans l’admin, sélectionnez
un fichier WebM à convertir, plusieurs fichiers WebM à assembler ou un dossier
de session ; l’ordre naturel des noms est utilisé. Chaque WebM est ré-encodé
séparément en MP4 H.264/AAC, normalisé en 1280 × 720 à 24 images/s. Le
redimensionnement conserve les proportions, ajoute des bandes noires au besoin
et la cadence constante absorbe les changements de dimensions pendant la capture.
Les erreurs ponctuelles de décodage sont ignorées lorsque possible ; un morceau
qui ne peut pas être converti est journalisé puis ignoré, tandis que les autres
sont assemblés. Le nom de sortie est déduit du fichier ou dossier sélectionné ;
il peut être ajusté dans le champ prévu à cet effet.
Le moteur FFmpeg WebAssembly et ses utilitaires sont chargés à la demande depuis
jsDelivr ; une connexion Internet est donc requise pour l’assemblage. La sortie
est nommée `<testeur>_YYYY-MM-DD_HH-mm-ss.mp4`, avec `libx264 -crf 28`, audio
AAC à `96k` et `-movflags +faststart`.
L’admin affiche les journaux FFmpeg pendant l’assemblage ; les fichiers écrits
dans son système virtuel, les morceaux ignorés et l’ordre des segments dans
`concat_list.txt` y sont également indiqués pour faciliter le diagnostic. Les
WebM et MP4 intermédiaires sont supprimés du système virtuel après l’assemblage.
