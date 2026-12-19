/* Manevre Live — configurare frontend.
 * API = URL-ul /exec al deployment-ului Web App (Deploy → Manage deployments).
 * La un deployment nou se schimbă URL-ul; la „New version” pe același deployment, NU. */
window.ML_CONFIG = {
  API: 'https://script.google.com/macros/s/AKfycbzyvV9LfAAHgwHJ9mbhXW63isDJHWv8WMWOB3Pyk4AZA9fyrlXkLJCBg-lfGKSC01GrmA/exec',
  POLL_VIEW_SEC: 60,       // conducere
  POLL_DISP_SEC: 20,       // dispecer
  PRAG_COADA_MIN: 60,      // cea mai veche solicitare devine roșie peste acest prag
  PRAG_TIMP_MORT_MIN: 15,  // timp mort raportare devine roșu peste acest prag
  PRAG_ASTEPTARE_MIN: 60   // așteptarea medie devine roșie peste acest prag
};
