// ─────────────────────────────────────────────────────────────────
// Config.gs – Configuración global de NEWS BOT
// ─────────────────────────────────────────────────────────────────

const props = PropertiesService.getScriptProperties();

const BACKUP_FOLDER_ID  = props.getProperty('BACKUP_FOLDER_ID') || '';
const CLAUDE_API_KEY    = props.getProperty('CLAUDE_API_KEY');
const GEMINI_API_KEY    = props.getProperty('GEMINI_API_KEY');

// Stitch Config
const STITCH_APP_ID     = props.getProperty('STITCH_APP_ID');
const STITCH_API_KEY    = props.getProperty('STITCH_API_KEY');

// GitHub Config
const GITHUB_TOKEN      = props.getProperty('GITHUB_TOKEN');
const GITHUB_REPO       = props.getProperty('GITHUB_REPO_NAME');

// Lista de newsletters preconfiguradas.
// Se combinan con las que el usuario añada dinámicamente desde la app.
// Para empezar desde cero, deja este array vacío: []
const NEWSLETTER_LABELS = [
  'Newsletters/AI Tool Report',
  'Newsletters/AI Varios',
  'Newsletters/Adobe',
  'Newsletters/Backlinko',
  'Newsletters/Better Business World',
  'Newsletters/Big Desk',
  'Newsletters/Big Machines',
  'Newsletters/Bloomberg',
  'Newsletters/Codeacademy',
  'Newsletters/Coursera',
  'Newsletters/Creator Spotlight',
  'Newsletters/Dwarkesh Patel',
  'Newsletters/Everyday AI',
  'Newsletters/Evolving AI',
  'Newsletters/Exploding Topics',
  'Newsletters/Fei Fei Li',
  'Newsletters/Figma',
  'Newsletters/Future Blueprint',
  'Newsletters/Futurism',
  'Newsletters/GenAI',
  'Newsletters/Google',
  'Newsletters/HeyGen',
  'Newsletters/Live Science',
  'Newsletters/Medium Daily',
  'Newsletters/Mentes Artificiales',
  'Newsletters/Searchengine Land',
  'Newsletters/Sketchplanations',
  'Newsletters/Storytelling Edge',
  'Newsletters/Superhuman',
  'Newsletters/TLDR',
  'Newsletters/TechRadar',
  'Newsletters/Techcrunch',
  'Newsletters/The Edge',
  'Newsletters/The Neuron',
  'Newsletters/The Rundown',
  'Newsletters/WSJ',
  'Newsletters/Why We Buy',
  'Newsletters/eLearning Brothers',
];

const MAX_LINKS_PER_NEWSLETTER = 5;
const FETCH_DAYS_BACK          = 1;
const MAX_CONTENT_LENGTH       = 8000;
