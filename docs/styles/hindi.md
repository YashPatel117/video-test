# Hindi narration (language = "hi")

The Hindi voice (Kokoro `hf_alpha`, `hf_beta`, `hm_omega`, `hm_psi`) reads **Devanagari**. Write so it sounds like a
popular Hindi YouTube narrator, not a government circular.

- **Energy:** sound like a popular Hindi storyteller / news explainer — lively, curious, a little dramatic. Short, punchy
  sentences; questions to the viewer; exclamations where they fit ("और यहीं से सब बदल गया!"). Use `pace: "slow"` only
  for 2-4 key moments (hook, the big reveal, the last line); most scenes normal, quick lists `fast`.
- **Everyday Hindustani**, the way people speak: "लेकिन", "असल में", "सोचिए", "यानी". Avoid heavy Sanskritised words
  (prefer "शुरुआत" over "प्रारंभ", "मदद" over "सहायता") and avoid Urdu words most viewers won't know.
- **Write everything spoken in Devanagari**, including English names and terms the viewer knows in English:
  "नासा", "जेम्स वेब टेलीस्कोप", "आरबीआई", "ऑटोमन एम्पायर". Never mix Latin letters into `narration`.
- **Numbers in words** as spoken: "चौदह सौ तिरपन", "बीस लाख", "करीब तीन सौ किलोमीटर". Use lakh / crore for Indian
  audiences. Digits are fine in `onScreenText` and `stat` params.
- Short sentences, "आप" form, questions to the viewer ("क्या आप जानते हैं…?"), "…" for dramatic pauses, "।" or "." to end
  sentences.
- `onScreenText`, short titles and `hook`s: Hindi in Devanagari (2-6 words on screen). Keep `*emphasis*` on single words.
- **YouTube metadata:** `long.title` in Hindi with 1-2 English keywords people search for (e.g. "क़ुस्तुंतुनिया का पतन |
  Fall of Constantinople"); `description` Hindi first, then a short English summary; `tags` mixed Hindi + English.
- `visual.query` stays **English** (the image archives are searched in English).
- Shorts captions (`caption`): Hindi + hashtags in both languages (#इतिहास #history).
