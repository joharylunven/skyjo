// Mots de Chavanames : noms courants, un seul mot, 10 lettres au plus (pour rester lisibles sur
// téléphone), de préférence à plusieurs sens. Pour en ajouter : une virgule et c'est tout.

export const WORDS = `
abeille, accord, acteur, addition, agent, aigle, aiguille, aile, aimant, allumette, ampoule, ananas, ancre, ange, anneau, antenne, araignée,
arbre, arc, argent, armoire, atlas, atout, aube, avion, avocat, baguette, baie, balai, balance, baleine, balle, ballon, bambou, banane, banc,
bande, banque, bar, barbe, barrage, basket, bateau, bâton, batterie, bec, berger, beurre, bière, billet, bise, blague, boîte, bombe, botte,
bouche, boucle, bougie, boulet, bourse, bouteille, bouton, branche, bras, brique, brosse, bruit, bulle, bureau, but, cabane, cabinet, câble, cadre,
café, cage, caisse, camp, canard, canne, canon, capitaine, car, carreau, carte, carton, cascade, casque, cave, ceinture, cerise, chaîne,
chaise, chameau, champ, chance, chapeau, charbon, charme, château, chaussure, chef, cheminée, chemise, chêne, cheval, chèvre, chien, chocolat,
chou, cible, ciel, cigale, cinéma, cirque, ciseaux, citron, classe, clé, cloche, clou, club, code, coeur, coffre, col, colle, colonne, comète,
compas, comète, concert, console, coq, coquille, corde, corne, côte, couronne, course, court, cousin, couteau, couverture, crapaud, crème, crêpe,
critique, crochet, croix, cube, cuisine, dé, dent, dentiste, désert, dessin, diamant, dinosaure, docteur, doigt, douche, dragon, drapeau, droit,
eau, échelle, éclair, école, écran, éléphant, église, émeraude, enclume, encre, enfant, entrée, épée, épice, éponge, escalier, espace, espion, essence,
étoile, étude, éventail, facteur, farine, fantôme, fée, fenêtre, fer, ferme, feu, feuille, ficelle, figue, filet, film, flamme, flèche, fleur, fleuve,
flûte, foire, forêt, forge, formule, four, fourmi, fraise, français, frigo, fromage, front, fusée, galerie, gant, gardien, gare, gâteau, géant, gel,
genou, girafe, glace, gomme, gorge, goutte, grain, grenade, grenouille, griffe, grue, guépard, guerre, guide, guitare, herbe, héros, hibou, histoire,
hiver, homard, horloge, hôpital, hôtel, huile, île, iris, ivoire, jardin, jean, jeu, joker, journal, jumelles, jungle, jupe, kangourou, kiwi, lac, laine,
lait, lampe, langue, lapin, laser, lentille, lettre, levier, licorne, ligne, lion, lit, livre, loup, loupe, lumière, lune, lunettes, machine, magie, main,
maîtresse, manche, manège, marche, marché, marin, marque, marron, marteau, masque, mémoire, menu, mer, message, métro, miel, mine, miroir, mode, molaire,
montagne, montre, moteur, mouche, moulin, mousse, moustache, moustique, muraille, muscle, musée, navette, neige, niche, noeud, noix, note, nuage, nuit, numéro,
oeil, oeuf, oignon, oiseau, ombre, onde, opéra, orange, orchestre, ordre, oreille, orgue, or, os, ours, page, paille, pain, palais, palme, panier, panneau, papier,
papillon, parachute, parapluie, parc, partie, passe, pastille, pâte, patron, peigne, peinture, pelle, pendule, perle, perroquet, phare, phoque, piano,
pièce, pied, pieuvre, pigeon, pile, pilote, pince, pinceau, pingouin, pirate, piscine, piste, pizza, plage, plan, planche, plante, plat, plateau, plongeur, plume, poche, poêle,
poids, point, poire, poison, poisson, poivre, police, pomme, pompe, pompier, pont, port, porte, poste, pot, poudre, poule, poulet, poumon, poupée, prince, prise,
prison, puce, puits, pyramide, quai, quartier, queue, radio, raisin, rame, raquette, rasoir, rayon, recette, règle, reine, renard, requin, ressort, restaurant, réveil,
rideau, robe, robinet, robot, roche, roi, rose, roue, route, ruban, ruche, sable, sac, salade, sang, sapin, sardine, satellite, sauce, saut, savon, scène, science, secret,
sel, selle, serpent, serrure, sifflet, sirène, ski, soldat, soleil, sorcière, souris, squelette, stade, statue, station, sucre, tableau, tablier, tache, talon, tambour, tank, tapis,
tarte, tasse, taupe, taxi, temple, temps, tennis, tente, terre, théâtre, thé, ticket, tigre, timbre, tissu, toile, toit, tomate, tonneau, torche, tortue, touche, tour, train,
traîneau, trésor, tribunal, triangle, trombone, trompette, trône, trou, tube, tuile, tulipe, tunnel, usine, vache, vague, vaisseau, valise, vampire, vase, veau, vélo, vent, ver, verre,
veste, viande, vin, violon, virus, vis, voile, voisin, voiture, volant, volcan, voleur, wagon, yaourt, yoga, zèbre, zéro
`
  .split(',')
  .map((w) => w.trim().replace('coeur', 'cœur').replace('noeud', 'nœud').replace(/^oe/, 'œ'))
  .filter((w, i, all) => w && w.length <= 10 && all.indexOf(w) === i);
