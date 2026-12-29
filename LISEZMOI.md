# Stock Mozaïk

Application de stock alimentaire pour tablette Android. Sans serveur : les données restent sur la tablette, l'application fonctionne sans réseau.

## Installation

**1. Mettre l'application en ligne (sur un ordinateur, une seule fois)**
- Créer un compte sur github.com, puis un dépôt **public** nommé `stock-mozaik` (*New repository*).
- Cliquer sur *uploading an existing file*, glisser **tous les fichiers de ce dossier** (pas le dossier lui-même), puis *Commit changes*.
- Aller dans *Settings* > *Pages*, choisir la branche `main` et le dossier `/ (root)`, puis *Save*. Attendre quelques minutes.
- L'adresse est `https://VOTRE-COMPTE.github.io/stock-mozaik/`.

**2. Installer sur la tablette**
- Ouvrir cette adresse dans **Chrome**, puis menu ⋮ > *Ajouter à l'écran d'accueil* > *Installer*.

**3. Premier lancement**
- Ouvrir l'icône **Stock**, saisir les prénoms et un code PIN, puis importer le catalogue (*Export / Import* > *Catalogue*).

Le dépôt est public : ne jamais y déposer de vrais bons, sauvegardes ou catalogues. Ils s'importent directement sur la tablette.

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

## En cuisine

- *Dégeler*, *Ouvrir* ou *Réchauffer* sort le produit de la réserve et lui donne une limite courte. On termine par *Utilisé* ou *Jeté*. Il ne retourne jamais en réserve.
- **Dégelé** : 48 h, à 4 °C maximum (guide Horeca G-023, point 6.8). **Réchauffé** : le jour même (point 8.2). **Ouvert** : durée de l'emballage, demandée une fois puis retenue.
- La limite ne dépasse jamais la DLC d'origine. Les durées se règlent par produit dans le *Catalogue*.

## Machine à snacks

- *Remplir la machine* prend les produits en réserve, dates les plus proches d'abord, et garde chaque date.
- *Faire le relevé* : indiquer ce qui reste ; la différence est comptée comme vendue.

## Sauvegardes

- *Export / Import* > *Envoyer vers Drive ou par mail* : idéalement chaque jour. Un rappel s'affiche à l'accueil après 2 jours, en rouge après 7.
- Le fichier envoyé finit par `.txt`, celui enregistré sur la tablette par `.json`. Le contenu est le même, les deux se restaurent.
- Tablette perdue : installer sur la nouvelle, puis *Restaurer une sauvegarde* au premier écran.
- Vider les données de Chrome ou du site, ou désinstaller l'application, peut effacer le stock. Sauvegarder d'abord.
- Le code PIN est demandé pour supprimer, restaurer et changer les réglages. Il n'est pas dans la sauvegarde. Il évite les erreurs, ce n'est pas une protection contre la malveillance. Code oublié : sauvegarder, effacer les données du site dans Chrome, restaurer, choisir un nouveau code.

## Règles appliquées

- **FEFO** : date la plus proche d'abord, puis ordre d'entrée. Les lots sans date passent en dernier.
- **Alertes** : 3 jours avant une DLC, 14 jours avant une DDM (*Réglages*), ou un délai propre au produit (*Catalogue*).
- **DLC dépassée** : jamais proposée en sortie, uniquement en perte.
- **DDM dépassée** : à vérifier. « Encore bon » suspend le rappel 14 jours.
- **Sortie supérieure au stock connu** : acceptée, l'écart est tracé et le produit passe « à recompter ».
- **Annulation** : le jour même. La saisie annulée reste dans l'historique.
- **Reliquat** : créé pour chaque ligne partielle, manquante ou refusée. Ouvert jusqu'à relivré, crédité ou abandonné.
- **Deux dates pour un même article d'une livraison** : bouton « + Une autre date dans cette livraison ».

## Modifier l'application

| Fichier | Rôle |
|---|---|
| `db.js` | Schéma et accès aux données |
| `metier.js` | Règles de stock |
| `fournisseurs.js` | Lecture des documents de chaque fournisseur |
| `echange.js` | Import et export |
| `pdf.min.js`, `pdf.worker.min.js` | Bibliothèque PDF.js (Mozilla, licence Apache 2.0), ne pas modifier |
| `app.js`, `styles.css`, `index.html` | Interface |
| `sw.js` | Fonctionnement hors ligne |

Après toute modification, augmenter `VERSION` dans `sw.js` (`v3.1` → `v3.2`), puis déposer les fichiers sur GitHub. La tablette proposera la mise à jour, sans toucher aux données.
