# Stock Mozaïk

Application de stock alimentaire pour tablette Android. Le stock est partagé entre tous les appareils connectés. L'application fonctionne aussi sans réseau.

## Installation

**1. Mettre l'application en ligne (sur un ordinateur, une seule fois)**
- Créer un compte sur github.com, puis un dépôt **public** nommé `stock-mozaik` (*New repository*).
- Cliquer sur *uploading an existing file*, glisser **tous les fichiers de ce dossier** (pas le dossier lui-même), puis *Commit changes*.
- Aller dans *Settings* > *Pages*, choisir la branche `main` et le dossier `/ (root)`, puis *Save*. Attendre quelques minutes.
- L'adresse est `https://VOTRE-COMPTE.github.io/stock-mozaik/`.

**2. Installer sur chaque appareil**
- Ouvrir cette adresse dans **Chrome**, puis menu ⋮ > *Ajouter à l'écran d'accueil* > *Installer*.

**3. Premier lancement**
- Ouvrir l'icône **Stock** et se connecter avec le compte du gîte. Sur le tout premier appareil : saisir les prénoms et un code PIN, puis importer le catalogue (*Export / Import* > *Catalogue*).

Le dépôt est public : ne jamais y déposer de vrais bons, sauvegardes ou catalogues. Ils s'importent directement dans l'application.

## Connexion et partage

- **Un seul compte** pour le gîte : adresse e-mail et mot de passe, demandés une fois par appareil. Sans eux, on ne voit rien.
- Premier appareil : *Partager ces données*. Appareils suivants : se connecter suffit, tout arrive.
- Chaque saisie part tout de suite. Les autres appareils la reçoivent en 12 secondes environ, ou dès qu'on ouvre l'application.
- Le point en haut de l'écran : vert « À jour », orange « Hors ligne » ou « saisies en attente ». Rien n'est perdu : tout part au retour du réseau.
- Deux sorties en même temps comptent toutes les deux. Si le stock passe sous zéro, le produit est marqué *À recompter*.
- *Restaurer* et *effacer* agissent **sur tous les appareils** et demandent internet.
- Appareil perdu, ou départ de quelqu'un qui connaît le mot de passe : changer le mot de passe dans Firebase (Authentication), puis se reconnecter sur chaque appareil. Avant de donner ou revendre un appareil : *Réglages* > *Déconnecter cet appareil*.

## Appareils utilisés par plusieurs personnes

- Le prénom est oublié après 2 minutes sans saisie. Il est toujours redemandé pour les températures et les régimes.
- Le code PIN est demandé à chaque action protégée. Après 5 erreurs : 1 minute d'attente.
- **Même produit compté par deux personnes** : l'application montre les deux chiffres et demande lequel garder. Sans réseau, elle s'en aperçoit au retour et marque le produit *À recompter*.
- **Deux avis contraires sur un régime** : « Non » l'emporte.
- **Données remplacées pendant qu'un appareil était hors ligne** : ses saisies faites après sont reprises. Celles d'avant, devenues impossibles, ou faites sur un appareil dont l'heure est fausse, attendent dans *Accueil* > *Saisies à vérifier*.

## Importer une livraison

*Réception* > *Importer des documents* (plusieurs à la fois), ou depuis Gmail : ouvrir le PDF > *Partager* > *Stock*.

| Fournisseur | Document lu |
|---|---|
| Bidfood | Récapitulatif de commande, facture, note de crédit |
| Solucious | PDF « Détails de la commande » (garder le nom du fichier : il contient le numéro) |
| Cegès | Commande |
| Choppin | Facture |
| Cofeo | Mail de confirmation (.msg Outlook, ou *Coller un mail*) |

- La somme des lignes lues est comparée au total du document. Un écart est signalé.
- Une facture Bidfood complète la commande déjà importée : prix, n° de lot, différences entre reçu et facturé.
- Vidanges, consignes et traiteur sont reconnus et ignorés.
- Autre fournisseur : utiliser le format de `exemple-bon.csv`.
- Un PDF scanné (image) ne peut pas être lu.

## Compter le stock

1. *Inventaire* > choisir un endroit > toucher un produit.
2. Saisir les colis entiers, ce qu'il y a en plus à l'unité, et la date. « + Une autre date » pour un second lot.
3. *Enregistrer* : c'est gardé tout de suite, on peut s'arrêter et reprendre.
4. *J'ai fini* quand l'endroit est compté.

Erreur : retoucher le produit, ou *Stock* > *Corriger* (quantité, date, endroit). Les emplacements se renomment dans *Réglages*.

## Sortir un produit

- **Un appui sur la tuile = c'est sorti** (de la quantité « Pas des boutons » du produit). Appuyer plusieurs fois si besoin. *Annuler* reste affiché 10 secondes.
- **− 1 carton** : sort un carton entier, du premier lot qui en contient encore un. **− pièces** : sort un nombre précis, par exemple 25.
- *Autre quantité* (produits sans carton) : pour un nombre précis ou un autre lot. Le prénom est facultatif.
- **Suivi au comptage** (*Catalogue*, bouton de chaque produit) : aucune sortie à encoder. L'app déduit la consommation quand on compte l'endroit, et le rappelle après 7 jours.

## Cartons et contenu

- Le stock s'affiche en pièces et en cartons : « 95 pièces (1 carton de 60 + 35 pièces) ».
- La taille du carton est retenue **à chaque livraison** : 60 une fois, 160 la suivante. Elle se corrige dans *Stock* > *Corriger*.

## Photographier une date

1. Toucher l'appareil photo à côté d'une date, placer la date dans le cadre, *Prendre la photo*.
2. La date lue s'affiche en grand : *Oui*, *Corriger* ou *Reprendre la photo*. Rien n'est gardé sans *Oui*.

- **Un seul emballage dans le cadre.** Si plusieurs dates futures sont lues, l'application demande laquelle.
- Mois seul (`05.2028`) : fin du mois. Date dépassée, très lointaine ou illisible : un avertissement s'affiche.
- La lecture se fait sur l'appareil : aucune photo n'est envoyée ni gardée. Elle demande environ 24 Mo, téléchargés une fois en Wi-Fi, puis fonctionne sans réseau.
- Points d'encre sur une bouteille ou reflets : souvent illisible, taper la date.

## Scanner

- *Scanner un colis* sur un bon : trouve la ligne et la marque reçue. Si l'étiquette du carton est au format GS1, la date et le n° de lot sont repris. Un code inconnu est retenu après une seule association.
- Les codes-barres simples des paquets ne contiennent pas de date : la photographier ou la saisir.

## En cuisine

- *Dégeler* ou *Ouvrir* sort le produit de la réserve et lui donne une limite courte. On termine par *Utilisé* ou *Jeté*. Il ne retourne jamais en réserve.
- **Dégelé** : 48 h, à 4 °C maximum (guide Horeca G-023, point 6.8). **Ouvert** : durée de l'emballage, demandée une fois puis retenue.
- La limite ne dépasse jamais la DLC d'origine. Les durées se règlent par produit dans le *Catalogue*.

## Restes de plats

- *En cuisine* > *Garder un reste* : nom du plat, quantité, puis les conditions à respecter. L'application calcule la limite et affiche le texte à écrire sur la boîte.
- **Plat chaud refroidi** : 3 jours (le guide admet 3 à 4 jours, point 8.1). **Plat froid** : 24 h (point 10).
- À jeter, jamais à garder : ce qui revient des tables, le buffet froid, un plat déjà réchauffé.
- Un reste ne remet rien en stock : ses ingrédients sont déjà sortis.

## Températures

- Un relevé par jour et par appareil. Un oubli est rappelé à l'accueil. Le signe − est déjà mis pour les surgélateurs.
- Au-dessus du maximum, l'application demande ce qui a été fait. Maximum par défaut : 7 °C et −18 °C (guide, annexe 3), à régler par appareil dans *Réglages*.
- Le registre du mois s'imprime et s'exporte. *Remettre le stock à zéro* ne l'efface pas.

## Mode Étudiant

*Plus* > *Mode Étudiant* : cet appareil ne montre que Sortie, En cuisine, Températures et Perte. L'équipe touche *Équipe* et tape le code PIN pour avoir le menu complet. Le mode Étudiant revient seul après 5 minutes sans activité. Les saisies sont au nom de « Étudiant ». Le réglage reste sur l'appareil, même après une restauration.

## Régimes

- Vide par défaut. « Oui » se note emballage en main, avec un prénom et la date. « Peut contenir des traces » = Non.
- Une nouvelle référence de fournisseur repasse le produit « à confirmer ».
- Le filtre ne montre que les « Oui ». **Une recette peut changer sans changer de référence : en cas d'allergie, toujours relire l'emballage du jour.**

## À commander

- La liste reprend les produits signalés « bientôt vide », épuisés depuis peu ou sous leur minimum. L'application n'envoie aucune commande : on copie la liste.

## Machine à snacks

- *Remplir la machine* prend les produits en réserve, dates les plus proches d'abord, et garde chaque date.
- *Faire le relevé* : indiquer ce qui reste ; la différence est comptée comme vendue.

## Sauvegardes

- **Automatique :** une copie par jour chez Google, les 14 dernières. *Export / Import* > *Voir les copies* pour revenir en arrière.
- **En plus, une fois par mois :** *Envoyer vers Drive ou par mail*. Utile si le compte Google lui-même a un problème.
- Le fichier envoyé finit par `.txt`, celui enregistré sur l'appareil par `.json`. Le contenu est le même, les deux se restaurent.
- Appareil perdu ou cassé : se connecter sur un autre, tout revient. Seules les saisies pas encore envoyées sont perdues.
- Le code PIN, commun à tous les appareils, est demandé pour supprimer, restaurer et changer les réglages. Il évite les erreurs ; la vraie protection est le mot de passe du compte.

## Règles appliquées

- **FEFO** : date la plus proche d'abord, puis ordre d'entrée. Les lots sans date passent en dernier.
- **Alertes** : 3 jours avant une DLC, 14 jours avant une DDM (*Réglages*), ou un délai propre au produit (*Catalogue*).
- **DLC dépassée** : jamais proposée en sortie, uniquement en perte.
- **DDM dépassée** : à vérifier. « Encore bon » suspend le rappel 14 jours.
- **Sortie supérieure au stock connu** : acceptée, l'écart est tracé et le produit passe « à recompter ».
- **Annulation** : le jour même. La saisie annulée reste dans l'historique.
- **Reliquat** : créé pour chaque ligne partielle, manquante ou refusée. Ouvert jusqu'à relivré, crédité ou abandonné.
- **Deux dates pour un même article d'une livraison** : bouton « + Une autre date dans cette livraison ».

## Versions

- **4.3** : réponses simultanées, heure de l'appareil fausse, saisie refusée par Google, relivraison en double, fermeture sans enregistrer.
- **4.2** : corrections du partage (régimes, comptages, restauration), code PIN, appareils partagés.
- **4.1** : restes, températures, mode Étudiant, régimes, liste de commande.
- **4.0** : connexion et partage entre appareils.

## Modifier l'application

`tests/` contient les essais automatiques et `firestore.rules` le modèle des règles. L'application ne les utilise pas.

| Fichier | Rôle |
|---|---|
| `db.js` | Schéma et accès aux données |
| `metier.js` | Règles de stock |
| `fournisseurs.js` | Lecture des documents de chaque fournisseur |
| `echange.js` | Import et export |
| `pdf.min.js`, `pdf.worker.min.js` | Bibliothèque PDF.js (Mozilla, licence Apache 2.0), ne pas modifier |
| `app.js`, `styles.css`, `index.html` | Interface |
| `sync.js` | Partage entre appareils : file d'envoi, réception, copies automatiques |
| `nuage.js` | Dialogue avec Google (Firebase). Contient la configuration publique, jamais le mot de passe |
| `firebase.min.js` | Outils Firebase 13.5.1 (Google, licence Apache 2.0), ne pas modifier |
| `sw.js` | Fonctionnement hors ligne |
| `lecture.js` | Lecture du texte d'une photo |
| `lecture-zones.onnx`, `lecture-texte.onnx` | Modèles PP-OCRv3 (PaddleOCR, licence Apache 2.0), ne pas modifier |
| `ort.wasm.min.js`, `ort-wasm-simd-threaded.*` | ONNX Runtime Web 1.20.1 (Microsoft, licence MIT), ne pas modifier |

Après toute modification, augmenter `VERSION` dans `sw.js` (`v4.3` → `v4.4`), puis déposer les fichiers sur GitHub. La tablette proposera la mise à jour, sans toucher aux données.
