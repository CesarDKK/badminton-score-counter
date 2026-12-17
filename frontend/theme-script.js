// Tema — emnet "Tema" under Indstillinger (settings.html#tema).
// Et klik på et tema viser farverne på siden med det samme; de gemmes først med
// "Gem på alle skærme" i bjælken nederst, så ét klik ikke ændrer hele hallens skærme.
// showMessage ligger i settings-script.js.
(function () {
'use strict';

const api = window.BadmintonAPI;
const el = (id) => document.getElementById(id);

// Temaer
// Standard er skifer-paletten (fra nov. 2026). Det tidligere lilla standardtema
// hedder nu Klassisk. Migration 043 flytter klubber, der stadig havde det gamle
// standardtema, over på det nye.
const THEME_PRESETS = {
    default: {
        name: 'Standard',
        colorPrimary: '#4a5c6a',
        colorAccent: '#e94560',
        colorBgDark: '#11212d',
        colorBgContainer: '#253745',
        colorBgCard: '#06141b'
    },
    classic: {
        name: 'Klassisk',
        colorPrimary: '#533483',
        colorAccent: '#e94560',
        colorBgDark: '#1a1a2e',
        colorBgContainer: '#16213e',
        colorBgCard: '#252347'
    },
    ocean: {
        name: 'Ocean',
        colorPrimary: '#2563eb',
        colorAccent: '#06b6d4',
        colorBgDark: '#0c1f2e',
        colorBgContainer: '#0f2942',
        colorBgCard: '#0a1f3d'
    },
    forest: {
        name: 'Skov',
        colorPrimary: '#16a34a',
        colorAccent: '#84cc16',
        colorBgDark: '#0f1f0f',
        colorBgContainer: '#1a2e1a',
        colorBgCard: '#0d2615'
    },
    sunset: {
        name: 'Solnedgang',
        colorPrimary: '#dc2626',
        colorAccent: '#f97316',
        colorBgDark: '#1f0f0f',
        colorBgContainer: '#2e1a1a',
        colorBgCard: '#260d0d'
    },
    royal: {
        name: 'Kongeligt',
        colorPrimary: '#7c3aed',
        colorAccent: '#ec4899',
        colorBgDark: '#1a0f2e',
        colorBgContainer: '#251642',
        colorBgCard: '#1d0f3d'
    },
    monochrome: {
        name: 'Monokrom',
        colorPrimary: '#6b7280',
        colorAccent: '#9ca3af',
        colorBgDark: '#111827',
        colorBgContainer: '#1f2937',
        colorBgCard: '#374151'
    },
    marine: {
        // Marineblå og hvid (fx Hillerød, logo #00056b på hvid). Sidebaggrunden er næsten
        // sort-blå, så de blå flader og de hvide 3 %-kort på forsiden kan skelnes
        name: 'Marine',
        colorPrimary: '#3b4ee0',
        colorAccent: '#ffffff',
        colorBgDark: '#00021c',
        colorBgContainer: '#0a1280',
        colorBgCard: '#000114'
    }
};

// Farvefelterne i "Egne farver": <id> er farvevælgeren, <id>Hex er tekstfeltet
const FELTER = {
    colorPrimary: 'color_primary',
    colorAccent: 'color_accent',
    colorBgDark: 'color_bg_dark',
    colorBgContainer: 'color_bg_container',
    colorBgCard: 'color_bg_card'
};
const HEX = /^#[0-9A-Fa-f]{6}$/;

function saetFelter(farver) {
    for (const id of Object.keys(FELTER)) {
        el(id).value = farver[id];
        el(`${id}Hex`).value = farver[id];
    }
}

function markerTema(navn) {
    document.querySelectorAll('.tema').forEach(k => k.setAttribute('aria-pressed', String(k.dataset.tema === navn)));
}

function tegnTemaer() {
    el('temaer').replaceChildren(...Object.entries(THEME_PRESETS).map(([noegle, t]) => {
        const knap = document.createElement('button');
        knap.type = 'button';
        knap.className = 'tema';
        knap.dataset.tema = noegle;
        knap.setAttribute('aria-pressed', 'false');
        const proeve = document.createElement('span');
        proeve.className = 'tema__proeve';
        proeve.style.background = t.colorBgContainer;
        for (const farve of [t.colorPrimary, t.colorAccent, t.colorBgDark]) {
            const prik = document.createElement('i');
            prik.style.background = farve;
            proeve.append(prik);
        }
        knap.append(proeve, t.name);
        knap.addEventListener('click', () => {
            saetFelter(t);
            markerTema(noegle);
            visProeve(noegle, t);
        });
        return knap;
    }));
}

// Det gemte tema: marker det og fyld farvefelterne
async function hentTema() {
    try {
        const t = await api.getTheme();
        const farver = {};
        for (const [id, kolonne] of Object.entries(FELTER)) farver[id] = t[kolonne];
        saetFelter(farver);
        markerTema(t.theme_name);
        const kendt = THEME_PRESETS[t.theme_name];
        el('temaNu').textContent = `Nu: ${kendt ? kendt.name : 'egne farver'}`;
        el('temaEgne').open = !kendt;
    } catch (fejl) {
        console.error('Temaet kunne ikke hentes:', fejl);
        el('temaNu').textContent = 'Det gemte tema kunne ikke hentes';
    }
}

// ── Prøv et tema af ──
// Går gennem theme-loaderens applyTheme, så også de afledte farver følger med
// (--color-*-rgb, tekstfarven på knapper osv.).
let proeve = null;

function visProeve(navn, farver) {
    proeve = { navn, farver };
    const tema = {};
    for (const [id, kolonne] of Object.entries(FELTER)) tema[kolonne] = farver[id];
    window.applyTheme(tema);
    el('previewBar').hidden = false;
}

function proevEgneFarver() {
    const farver = {};
    for (const id of Object.keys(FELTER)) farver[id] = el(`${id}Hex`).value.trim();
    // Ugyldige værdier må ikke blive til NaN-farver
    if (Object.values(farver).some(f => !HEX.test(f))) {
        showMessage('Fejl', 'Nogle farveværdier er ugyldige. Brug formatet #RRGGBB');
        return;
    }
    markerTema(null);
    visProeve('custom', farver);
}

// Bjælken bliver stående, til temaet faktisk er gemt — ellers stod siden med
// ugemte farver uden nogen vej til at gemme dem.
async function gemProeve() {
    if (!proeve) return;
    const { navn, farver } = proeve;
    const knap = el('previewSaveBtn');
    knap.disabled = true;
    try {
        await api.updateTheme({
            themeName: navn,
            colorPrimary: farver.colorPrimary,
            colorAccent: farver.colorAccent,
            colorBgDark: farver.colorBgDark,
            colorBgContainer: farver.colorBgContainer,
            colorBgCard: farver.colorBgCard
        });
        proeve = null;
        el('previewBar').hidden = true;
        if (window.loadTheme) await window.loadTheme();   // anvender og cacher det gemte tema
        await hentTema();
        AdminUI.kvittering('Temaet er gemt');
    } catch (fejl) {
        console.error('Temaet kunne ikke gemmes:', fejl);
        showMessage('Fejl', 'Temaet kunne ikke gemmes: ' + fejl.message);
    } finally {
        knap.disabled = false;
    }
}

// Tilbage til det gemte tema: cachen først (virker også uden net), så serveren
async function fortrydProeve() {
    proeve = null;
    el('previewBar').hidden = true;
    try {
        const cachet = localStorage.getItem('cachedTheme');
        if (cachet && window.applyTheme) window.applyTheme(JSON.parse(cachet));
    } catch { /* ingen cache */ }
    if (window.loadTheme) await window.loadTheme();
    await hentTema();
}

function start() {
    tegnTemaer();
    for (const id of Object.keys(FELTER)) {
        el(id).addEventListener('input', () => { el(`${id}Hex`).value = el(id).value; });
        el(`${id}Hex`).addEventListener('input', () => { if (HEX.test(el(`${id}Hex`).value)) el(id).value = el(`${id}Hex`).value; });
    }
    el('previewThemeBtn').addEventListener('click', proevEgneFarver);
    el('previewSaveBtn').addEventListener('click', gemProeve);
    el('previewCancelBtn').addEventListener('click', fortrydProeve);
    return hentTema();
}

window.Tema = { start };
})();
