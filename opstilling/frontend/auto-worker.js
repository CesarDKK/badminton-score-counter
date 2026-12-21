/**
 * Auto i baggrunden: regner opstillingsforslag uden at fryse siden.
 * Ind:  { id, ctx, valg }
 * Ud:   { id, fremdrift: 0-1 } undervejs og til sidst { id, res }
 */
/* global importScripts, OpstillingRegler */
importScripts('holdkamp-formater.js?v=1', 'opstilling-regler.js?v=16');

self.onmessage = (e) => {
    const { id, ctx, valg } = e.data;
    let sidst = 0;
    const res = OpstillingRegler.auto(ctx, {
        ...valg,
        fremdrift: (del) => {
            const nu = Date.now();
            if (nu - sidst < 100) return;
            sidst = nu;
            self.postMessage({ id, fremdrift: del });
        }
    });
    self.postMessage({ id, res });
};
