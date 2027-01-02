// Sæsonstart (klubstyring, sæsonskifte): regler uden database.
//
// Selve skiftet sker af sig selv på holdenes datoer: de gamle hold står under
// "Tidligere sæsoner" med deres fremmøde, og de nye bliver de aktuelle. Her regnes
// kun klubbens overblik "Klar til sæsonstart?": de løse ender, der skal ordnes,
// før den nye sæson begynder. Tallene kommer fra fordelingen (routes/fordeling.js).

const ADVAR_DAGE = 30;   // så tæt på sæsonstart er en skjult kladde en fejl, ikke en kladde

const dageMellem = (fra, til) => Math.round((Date.parse(`${til}T00:00:00Z`) - Date.parse(`${fra}T00:00:00Z`)) / 86400000);
const flertal = (n, en, flere) => `${n} ${n === 1 ? en : flere}`;

/**
 * Det, der mangler, før næste sæson kan begynde.
 *   hold:     næste sæsons hold [{ navn, kladde, tider (antal), aabnet, aabner }]
 *   spillere: fordelingens spillere [{ medlem_id, placeret, hold_id, status, uafklaret, udmeldes }]
 *   betales:  { saeson, dato } eller null (klubben bruger ikke Betaling, eller holdene er gratis)
 * → null uden hold i næste sæson, ellers
 *   { start, dage, punkter: [{ id, tekst, antal, haster, hvor: 'tavle' | 'fordeling' | 'betaling' }] }
 * Et punkt er kun med, når der er noget at gøre. Ingen punkter = alt er klar.
 */
function klar({ idag, start, hold = [], spillere = [], betales = null }) {
    if (!hold.length || !start) return null;
    const dage = dageMellem(idag, start);
    const taet = dage <= ADVAR_DAGE;
    const punkter = [];
    const punkt = (id, antal, tekst, hvor, haster = false) => { if (antal) punkter.push({ id, antal, tekst, hvor, haster }); };
    const unikke = (liste) => new Set(liste.map(s => s.medlem_id)).size;

    const kladder = hold.filter(h => h.kladde);
    punkt('kladde', kladder.length, `${flertal(kladder.length, 'hold er', 'hold er')} stadig en kladde, som medlemmerne ikke kan se. Tryk "Vis sæsonen for medlemmerne", når planen er klar.`, 'tavle', taet);
    const udenTid = hold.filter(h => !h.tider);
    punkt('udentid', udenTid.length, `${flertal(udenTid.length, 'hold har', 'hold har')} ingen træningstid: ${udenTid.map(h => h.navn).join(', ')}.`, 'tavle');
    const ikke = spillere.filter(s => !s.placeret);
    punkt('ikkeplaceret', ikke.length, `${flertal(ikke.length, 'plads', 'pladser')} på denne sæsons hold er ikke fordelt endnu.`, 'fordeling');
    const mangler = spillere.filter(s => s.placeret && s.hold_id && ['', 'udloebet', 'trukket'].includes(s.status));
    punkt('udentilbud', mangler.length, `${flertal(mangler.length, 'placeret spiller har', 'placerede spillere har')} ikke fået et tilbud, der gælder.`, 'fordeling');
    const ude = spillere.filter(s => s.status === 'aabent');
    punkt('udensvar', ude.length, `${flertal(ude.length, 'tilbud venter', 'tilbud venter')} på svar fra familien.`, 'fordeling');
    const andet = spillere.filter(s => s.status === 'andet');
    punkt('andet', andet.length, `${flertal(unikke(andet), 'spiller vil', 'spillere vil')} gerne et andet hold.`, 'fordeling', taet);
    const uaf = spillere.filter(s => s.uafklaret && !s.udmeldes && s.status !== 'andet');
    punkt('uafklaret', unikke(uaf), `${flertal(unikke(uaf), 'spiller er', 'spillere er')} uafklaret: de har ingen plads i næste sæson og er ikke meldt ud.`, 'fordeling', taet);
    const lukkede = hold.filter(h => !h.kladde && !h.aabnet && !h.aabner);
    punkt('aabning', lukkede.length, `${flertal(lukkede.length, 'hold er', 'hold er')} lukket for tilmelding, og der er ikke sat en dato for, hvornår ${lukkede.length === 1 ? 'det' : 'de'} åbner for alle.`, 'fordeling', taet);
    punkt('betaling', betales && !betales.dato ? 1 : 0, `Der er ikke sat en betalingsdato for ${betales ? betales.saeson : ''}: kontingentet skal betales, så snart familien har sagt ja.`, 'betaling');
    return { start, dage, punkter };
}

module.exports = { klar, ADVAR_DAGE, dageMellem };
