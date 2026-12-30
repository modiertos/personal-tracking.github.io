// Groceries: is an item food or from the drugstore (drogeria)?
// Guessed from the name (Polish and English) until you choose it yourself.

export const GKINDS = [
  { id: 'food', name: 'Food', icon: '🍎' },
  { id: 'drug', name: 'Drugstore', icon: '🧴' },
];

const plain = (s) => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Beginnings of words, so Polish endings don't matter.
const STARTS = `szampon mydl toalet recznik chustecz husteczk pieluch pieluszk pampers podpask tampon wacik patyczk
  szczoteczk szczotk dezodorant antyperspirant perfum kosmety golark zyletk zmywark naczyn odplamiacz odkamieniacz
  odswiezacz wybielacz detergent gabk scierecz zwirek swieczk zapalk bateri zarowk prezerwatyw makijaz szmink lakier
  zmywacz ibuprom apap paracetamol witamin domestos ludwik vanish persil nivea colgate
  shampoo soap toothpaste toothbrush toilet tissue diaper deodorant dishwash laundry sponge sunscreen razor
  mouthwash lotion conditioner cosmetic bleach batteries candle vitamin`.split(/\s+/);
// Whole words only: "żel" is not "żelki", "balsam" is not "balsamiczny", "tusz" is not "tuszonka".
const WORDS = ['zel', 'balsam', 'plyn', 'plyny', 'odzywka', 'plastry', 'leki', 'lek', 'tabletki', 'tusz', 'podklad', 'wc', 'cif', 'ariel', 'lenor', 'dove',
  'wlosow', 'zebow', 'ciala', 'twarzy', 'rak', 'golenia', 'prania', 'pranie', 'smieci', 'podlog', 'podlogi', 'szyb', 'floss',
  'krem (do|na)', 'worki na', 'nic dentystyczna', 'syrop na kaszel', 'folia (aluminiowa|spozywcza)', 'paper towels?', '(bin|trash) bags?', 'cat litter'];
const DRUG = new RegExp(`\\b(?:${STARTS.join('|')}|(?:${WORDS.join('|')})\\b)`);

const guess = (title) => (DRUG.test(plain(title)) ? 'drug' : 'food');

export const kindById = (id) => GKINDS.find((k) => k.id === id);
export const kindOf = (item) => kindById(item.kind) || kindById(guess(item.title));
