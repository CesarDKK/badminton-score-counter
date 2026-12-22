// Siden er kun for klubbens admin: uden login går den til admin-siden, før den tegnes
if (!window.BadmintonAPI.token) location.replace('admin.html');
