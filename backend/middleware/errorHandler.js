// Global error handler middleware
function errorHandler(err, req, res, next) {
    console.error('Error:', err);

    // Multer file upload errors
    if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'Filen er for stor. Maksimum 10MB.' });
    }

    if (err.code === 'LIMIT_FILE_COUNT') {
        return res.status(400).json({ error: 'For mange filer. Maksimum 10 filer ad gangen.' });
    }

    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({ error: 'Uventet fil felt.' });
    }

    // Øvrige fejl fra en upload (mærket i bevarKlub): afkortet, ødelagt eller
    // afbrudt multipart-krop, manglende feltnavn m.m. — klientens fejl (nr. 58c)
    if (err.uploadFejl) {
        return res.status(400).json({ error: 'Uploaden kunne ikke læses — den blev afbrudt eller er ødelagt. Prøv igen.' });
    }

    // Database errors
    if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'Duplikat post' });
    }

    if (err.code === 'ER_NO_REFERENCED_ROW_2') {
        return res.status(400).json({ error: 'Ugyldig reference' });
    }

    // Validation errors
    if (err.name === 'ValidationError') {
        return res.status(400).json({ error: err.message });
    }

    // JWT errors
    if (err.name === 'UnauthorizedError' || err.name === 'JsonWebTokenError') {
        return res.status(401).json({ error: 'Ugyldig autorisation' });
    }

    // Kroppen kunne ikke læses (body-parser: ugyldig JSON, for stor)
    if (err.type && err.status >= 400 && err.status < 500) {
        return res.status(err.status).json({ error: err.status === 413 ? 'Der blev sendt for meget data' : 'Forespørgslen kunne ikke læses' });
    }

    // Fejl med en status under 500 er vores egne og skrevet til brugeren. Resten
    // er uventede: teksten står i loggen herover og sendes ikke ud — den kan
    // røbe tabeller, stier og adresser
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
    res.status(err.status || 500).json({ error: 'Der skete en fejl på serveren. Prøv igen om lidt.' });
}

// 404 handler
function notFoundHandler(req, res) {
    res.status(404).json({ error: 'Endpoint ikke fundet' });
}

module.exports = {
    errorHandler,
    notFoundHandler
};
