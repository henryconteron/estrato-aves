import {guia} from './guia.mjs';

// Each expression describes a field mark, rather than a species name or a location.
// Alternatives within the same entry count once even if repeated by the observer.
const visual = {
  rapaz: ['silueta de rapaz', /\b(?:rapaz|rapaces|aguila|gavilan)\b/],
  quetzal: ['aspecto de quetzal', /\bquetzal\b/],
  cresta: ['cresta', /\b(?:cresta|penacho|copete)\b/],
  alasAnchas: ['alas anchas', /\balas? (?:muy )?(?:anchas?|amplias?)\b/],
  planeo: ['planeo', /\b(?:planeaba|planeando|planeo|planea)\b/],
  pechoCastano: ['partes inferiores castañas', /\b(?:pecho|vientre|abdomen) (?:de )?(?:color )?(?:castan[oa]s?|marron rojiz[oa]|cafe rojiz[oa])\b/],
  cabezaOscura: ['cabeza oscura', /\b(?:cabeza|capucha)(?: y (?:dorso|espalda))? (?:de )?(?:color )?(?:negr[oa]s?|oscur[oa]s?)\b/],
  cuerpoNegro: ['cuerpo oscuro', /\b(?:cuerpo|plumaje|ave|pajaro) (?:casi |totalmente |brillante |de color )?(?:negr[oa]|negruzc[oa])\b/],
  alasBarradas: ['barras en las alas', /\b(?:alas? (?:barradas?|rayadas?|con (?:barras|franjas|bandas))|(?:barras|franjas|bandas) (?:claras? |blancas? )?en (?:las? )?alas?)\b/],
  patasBarradas: ['patas barradas', /\b(?:patas|muslos) (?:barrad[ao]s|rayad[ao]s|con (?:barras|franjas))\b/],
  colaBarrada: ['bandas en la cola', /\b(?:cola (?:barrada|rayada|con (?:bandas|barras|franjas))|(?:bandas|barras|franjas) en la cola)\b/],
  cabezaBlanca: ['cabeza blanca', /\bcabeza (?:de color )?(?:blanca|blanquecina)\b/],
  antifaz: ['antifaz oscuro', /\b(?:antifaz|mascara) (?:de color )?(?:negr[oa]|oscur[oa])\b/],
  alasNegras: ['alas oscuras', /\balas (?:de color )?(?:negras|oscuras)\b/],
  colaTijera: ['cola ahorquillada', /\bcola (?:muy )?(?:larga y )?(?:muy |profundamente )?(?:ahorquillada|bifurcada|en (?:forma de )?(?:tijera|horquilla|uve|v))\b/],
  colaRedonda: ['cola redondeada', /\bcola (?:redondeada|redonda)\b/],
  gargantaRojiza: ['garganta rojiza', /\bgarganta (?:de color )?(?:rojiza|roja|rufa|castana)\b/],
  dorsoAzul: ['dorso azul', /\b(?:dorso|espalda|lomo) (?:de color )?azul(?:ado|ada)?\b/],
  crestaDisco: ['cresta redondeada o en disco', /\b(?:cresta|copete) (?:grande y )?(?:redondead[oa]|redond[oa]|en (?:forma de )?(?:disco|abanico))\b/],
  cuerpoRojo: ['cuerpo rojo o anaranjado', /\b(?:cuerpo|plumaje|ave|pajaro) (?:de color )?(?:roj[oa]|anaranjad[oa]|naranja|escarlata)\b/],
  crestaParaguas: ['cresta en forma de paraguas', /\b(?:cresta|copete|penacho) (?:como (?:un )?|en (?:forma de )?)(?:paraguas|sombrilla)\b/],
  pendulo: ['apéndice colgante en la garganta', /\b(?:apendice|adorno|pendulo|plumas?) (?:emplumado |largas? |colgantes? )?(?:que (?:le )?cuelga[n]? de|en|de|bajo) (?:la |el )?(?:garganta|cuello)\b/],
  dorsoVerde: ['dorso verde', /\b(?:dorso|espalda|lomo|cuerpo|plumaje) (?:de color )?verde\b/],
  vientreRojo: ['vientre rojo', /\b(?:vientre|abdomen|barriga|panza) (?:de color )?(?:roj[oa]|escarlata|carmesi)\b/],
  colaBlancaAbajo: ['blanco bajo la cola', /\b(?:cola (?:blanca (?:por debajo|abajo)|por debajo blanca)|(?:debajo de la cola|cara inferior de la cola) (?:era |de color )?blanc[oa])\b/],
  colaNegraAbajo: ['negro bajo la cola', /\b(?:cola (?:negra (?:por debajo|abajo)|por debajo negra)|(?:debajo de la cola|cara inferior de la cola) (?:era |de color )?negr[oa])\b/],
  pareceRama: ['aspecto de rama', /\b(?:pareci[ao]|como|imitaba) (?:una? )?(?:rama|palo|tronco)\b/],
  erguido: ['postura vertical', /\b(?:erguid[oa]|postura vertical|posad[oa] verticalmente)\b/],
  desdeSuelo: ['vuelo desde el suelo', /\b(?:volo|despego|saltaba|se levanto) (?:del|desde el) suelo\b/],
  bandaAlarBlanca: ['banda blanca en el ala', /\b(?:banda|franja)s? blancas? (?:en|sobre) (?:las?|el|ambas) alas?\b/],
};

const auditory = {
  chillidos: ['chillidos', /\b(?:chillidos?|chirridos?)\b/],
  grunidos: ['gruñidos', /\bgrunidos?\b/],
  rugido: ['rugido o gruñido', /\b(?:rugidos?|grunidos?|bramidos?)\b/],
  gutural: ['timbre gutural', /\b(?:guturales?|gutural|ronc[oa]s?)\b/],
  largo: ['sonido alargado', /\b(?:prolongad[oa]|alargad[oa]|larg[oa]|sostenid[oa])\b/],
  wahhooo: ['emisión parecida a «wah-hooo»', /\b(?:w[a]+h+[- ]?h*o{2,}|gua{3,}rr+)\b/],
  purGuir: ['frase parecida a «pur-güír»', /\bp[eu]r[- ]+(?:g?ui+r+|w[h]?e+r+)\b/],
  silbido: ['silbido', /\b(?:silbidos?|silbos?|silbad[oa]s?)\b/],
  inicioCorto: ['comienzo corto', /\b(?:(?:inicio|comienzo) (?:corto|breve)|(?:primera|una) (?:nota|silaba) (?:corta|breve)|(?:nota|silaba) inicial (?:breve|corta))\b/],
  finalLargo: ['final alargado', /\b(?:final (?:mas )?(?:larg[oa]|alargad[oa]|prolongad[oa])|ultima (?:nota|silaba) (?:mas )?(?:larga|alargada|prolongada))\b/],
  serieCorta: ['serie de tres a cinco notas', /\b(?:tres|cuatro|cinco|[345]) (?:notas|silbidos)\b/],
  rapido: ['ritmo rápido', /\b(?:rapid[oa]s?|seguid[oa]s?)\b/],
};

// A mark must occur in an affirmative clause. Unknown or doubtful marks are
// neither matches nor evidence against a species.
const doubt = /\b(?:no|ni|sin|quiza[s]?|posible(?:mente)?|tal vez|inciert[oa]|dudos[oa]|pareceria|parecia tener|creo|descart\w*|ocult[oa]s?|indistinguible|invisible|ausente|dudo|podria|parecid[oa] a|otra ave|otro pajaro)\b|[¿?]/;
function readMarks(fields, cues) {
  const found = new Map();
  for (const field of fields) {
    const text = String(field || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    for (const clause of text.split(/[,.;!\n]|\bpero\b/)) {
      if (!clause.trim() || doubt.test(clause)) continue;
      for (const [key, [label, pattern]] of Object.entries(cues)) {
        if (pattern.test(clause)) found.set(key, label);
      }
    }
  }
  return found;
}

export const localSpeciesCount = guia.filter(bird => bird.claves).length;
export function suggestBirds(fields) {
  const seen = ['visual', 'visual_y_auditiva'].includes(fields.detection);
  const heard = ['auditiva', 'visual_y_auditiva'].includes(fields.detection);
  const marks = new Map([
    ...readMarks(seen ? [fields.silueta, fields.plumaje, fields.conducta] : [], visual),
    ...readMarks(heard ? [fields.timbre, fields.voz] : [], auditory),
  ]);
  const candidates = [];
  if (marks.has('colaTijera') && marks.has('colaRedonda')) {
    return {candidates, prompt: 'Aparecen dos contornos distintos de la cola. Revisa si corresponden a la misma ave y qué forma alcanzaste a ver.'};
  }
  for (const bird of guia) {
    if (bird.contrastes?.some(key => marks.has(key))) continue;
    const matching = bird.claves?.filter(rule => rule.every(key => marks.has(key))) || [];
    if (!matching.length) continue;
    const keys = [...new Set([...matching.flat(), ...(bird.apoyo || []).filter(key => marks.has(key))])];
    candidates.push({bird, matched: keys.map(key => marks.get(key)),
      visual: keys.some(key => Object.hasOwn(visual, key)), auditory: keys.some(key => Object.hasOwn(auditory, key))});
  }
  candidates.sort((a, b) => b.matched.length - a.matched.length || a.bird.name.localeCompare(b.bird.name, 'es'));
  let prompt = 'Describe un patrón en una parte concreta del cuerpo o el contorno de las alas y la cola.';
  if (heard && !seen) prompt = '¿Cómo empieza y termina la frase? Anota las sílabas, las pausas y qué sonido se repite. Puedes adjuntar una grabación.';
  else if (marks.has('pechoCastano') || marks.has('alasAnchas') || marks.has('rapaz') || marks.has('planeo')) prompt = 'Si te pareció una rapaz, describe por separado la cabeza y el pecho. ¿Viste bandas en las alas o en la cola? ¿Qué forma tenía la cola?';
  else if (marks.has('vientreRojo') || marks.has('dorsoVerde') || marks.has('quetzal')) prompt = '¿Qué colores viste en el dorso y el vientre de la misma ave? Si lograste ver la cola desde abajo, anota su color y si tenía bandas.';
  else if (marks.has('cresta') || marks.has('cuerpoRojo')) prompt = 'Intenta describir el perfil de la cresta, si cubría el pico y el contraste del cuerpo con las alas.';
  else if (heard) prompt += ' Si también la oíste, describe la frase completa.';
  return {candidates, prompt};
}
