/** Phrases that are English sentences in Hindi words. Only ones nobody says in spoken Hindi, so a hit is worth a rewrite. */
const CALQUES: [RegExp, string][] = [
  [/एक नज़रिए से/, 'one way to see it'],
  [/असली (चाबी|कुंजी)/, 'the real key'],
  [/दिन के अंत में/, 'at the end of the day'],
  [/ईमानदारी की बात[।.]/, 'honestly.'],
  [/(ज़्यादा|अधिक) संतोष (देता|देती|मिलता)/, 'more satisfying'],
  [/ये? बातचीत देता/, 'gives conversation'],
  [/(ध्यान देने योग्य|उल्लेखनीय) (है|बात)/, 'it is worth noting'],
  [/के संदर्भ में/, 'in the context of'],
  [/नज़रें .{0,20}टिकी (थीं|हैं)/, 'eyes were fixed on'],
  [/मेज़ पर (लाता|लाती|लाते)/, 'brings to the table'],
  [/कमरे में हाथी/, 'elephant in the room'],
  [/असली सवाल (ये|यह) नहीं/, 'the real question is not…'],
];

/** Problems for the planner's correction round: lines that read like a translation. */
export function translatedLines(lines: {id: string; text: string}[]): string[] {
  return lines.flatMap(({id, text}) => {
    // NFC writes nukta letters (ज़ फ़ ड़ …) as base + nukta, the spelling the patterns above use.
    const t = text.normalize('NFC');
    const hit = CALQUES.find(([re]) => re.test(t));
    return hit ? [`${id}: sounds translated ("${hit[1]}"); say it the way a Hindi speaker would at home`] : [];
  });
}
