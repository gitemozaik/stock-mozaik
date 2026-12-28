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

## Essayer

1. *Export / Import* > *Fichiers d'exemple* : télécharger les trois fichiers.
2. Importer `exemple-catalogue.csv`, puis `exemple-bon.csv`.
3. Pointer la livraison. Une ligne est volontairement sans DLC, une autre est inconnue du catalogue.
4. Réimporter `exemple-bon.csv` : l'application refuse le doublon.
5. Quand les essais sont finis : *Réglages* > *Remettre le stock à zéro*, puis retirer du catalogue les produits d'exemple inutiles.

## Convertir un bon PDF en CSV

Donner le PDF à un assistant IA avec cette consigne, puis **comparer le résultat au PDF** avant l'import :

> Convertis ce bon de livraison en CSV UTF-8, séparateur point-virgule, avec exactement ces colonnes :
> numero_bon;numero_facture;fournisseur;date_livraison;reference;code_barre;libelle;quantite_commandee;unite_colis;contenance;unite_stock;prix_colis_htva;type_date;date_limite;lot_fournisseur
> Une ligne par article. Répète numéro, facture, fournisseur et date sur chaque ligne. quantite_commandee = nombre de colis commandés. contenance = nombre d'unités de stock dans un colis. unite_stock = pce, kg ou L. prix_colis_htva = prix d'UN colis hors TVA. type_date = DLC, DDM ou aucune. Dates en JJ/MM/AAAA. Laisse vide toute information absente du document, n'invente rien. Ignore les frais, consignes et totaux.

Colonnes obligatoires : `numero_bon`, `fournisseur`, `libelle`, `quantite_commandee`. Exemple : « 4 cartons de 6 × 1 L à 5,70 € le carton » donne `4;carton;6;L;5,70`.
Toujours écrire le nom d'un fournisseur de la même façon : il sert à reconnaître les doublons et les références.

## Sauvegardes

- *Export / Import* > *Envoyer vers Drive ou par mail* : idéalement chaque jour. Un rappel s'affiche à l'accueil après 2 jours, en rouge après 7.
- Le fichier envoyé finit par `.txt`, celui enregistré sur la tablette par `.json`. Le contenu est le même, les deux se restaurent.
- Tablette perdue : installer sur la nouvelle, puis *Restaurer une sauvegarde* au premier écran.
- Vider les données de Chrome ou du site, ou désinstaller l'application, peut effacer le stock. Sauvegarder d'abord.
- Le code PIN n'est pas dans la sauvegarde. Il évite les erreurs, ce n'est pas une protection contre la malveillance. Code oublié : sauvegarder, effacer les données du site dans Chrome, restaurer, choisir un nouveau code.

## Règles appliquées

- **FEFO** : date la plus proche d'abord, puis ordre d'entrée. Les lots sans date passent en dernier.
- **DLC dépassée** : jamais proposée en sortie, uniquement en perte.
- **DDM dépassée** : à vérifier. « Encore bon » suspend le rappel 14 jours.
- **Sortie supérieure au stock connu** : acceptée, l'écart est tracé et le produit passe « à recompter ».
- **Annulation** : le jour même. La saisie annulée reste dans l'historique.
- **Reliquat** : créé pour chaque ligne partielle, manquante ou refusée. Ouvert jusqu'à relivré, crédité ou abandonné.
- **Deux DLC pour un même article d'une livraison** : saisir la plus proche.

## Modifier l'application

| Fichier | Rôle |
|---|---|
| `db.js` | Schéma et accès aux données |
| `metier.js` | Règles de stock |
| `echange.js` | Import et export |
| `app.js`, `styles.css`, `index.html` | Interface |
| `sw.js` | Fonctionnement hors ligne |

Après toute modification, augmenter `VERSION` dans `sw.js` (`v1` → `v2`), puis déposer les fichiers sur GitHub. La tablette proposera la mise à jour, sans toucher aux données.
