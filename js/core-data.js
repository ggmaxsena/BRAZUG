/* ============================================================
   BRAZUG CORE FACTORY — Dados dos COREs
   ============================================================
   Para adicionar um novo CORE, basta inserir um objeto neste array.
   As páginas são geradas automaticamente a partir destes dados.
   ============================================================ */

/* Classes e especializações — mesmas 3 árvores do addon Core do Velho. */
const CORE_CLASSES = [
  { id: 'WARRIOR', name: 'Guerreiro', specs: ['Armas', 'Fúria', 'Proteção'] },
  { id: 'PALADIN', name: 'Paladino', specs: ['Sagrado', 'Proteção', 'Retribuição'] },
  { id: 'HUNTER', name: 'Caçador', specs: ['Domínio das Feras', 'Precisão', 'Sobrevivência'] },
  { id: 'ROGUE', name: 'Ladino', specs: ['Assassinato', 'Combate', 'Subterfúgio'] },
  { id: 'PRIEST', name: 'Sacerdote', specs: ['Disciplina', 'Sagrado', 'Sombra'] },
  { id: 'SHAMAN', name: 'Xamã', specs: ['Elemental', 'Aperfeiçoamento', 'Restauração'] },
  { id: 'MAGE', name: 'Mago', specs: ['Arcano', 'Fogo', 'Gelo'] },
  { id: 'WARLOCK', name: 'Bruxo', specs: ['Suplício', 'Demonologia', 'Destruição'] },
  { id: 'DRUID', name: 'Druida', specs: ['Equilíbrio', 'Feral', 'Restauração'] }
];

/* As 7 raids do addon: 1x 40 man, 2x 20 man e 4x 10 man. */
const CORE_RAIDS = [
  { id: 1, size: 40, name: 'Raid 40 man', leader: 'Fkeall' },
  { id: 2, size: 20, name: 'Raid 20 man #1', leader: 'Fkeall' },
  { id: 3, size: 20, name: 'Raid 20 man #2', leader: 'Sterftes' },
  { id: 4, size: 10, name: 'Raid 10 man #1', leader: 'Fkeall' },
  { id: 5, size: 10, name: 'Raid 10 man #2', leader: 'Sterftes' },
  { id: 6, size: 10, name: 'Raid 10 man #3', leader: 'A definir' },
  { id: 7, size: 10, name: 'Raid 10 man #4', leader: 'A definir' }
];

const VELHO_QUESTIONS = [
  { id: 'nick', type: 'text', label: 'Qual teu nick no WoW?', required: true, hint: 'Use o nome exato do personagem. O Discord precisa estar com o mesmo nick.' },
  { id: 'role', type: 'radio', label: 'Defina sua função:', required: true, options: ['Tank', 'Healer', 'DPS'] },
  {
    id: 'class',
    type: 'select',
    label: 'Qual sua classe?',
    required: true,
    options: CORE_CLASSES.map(c => ({ value: c.id, label: c.name }))
  },
  { id: 'spec', type: 'spec', label: 'Qual sua especialização?', required: true, classField: 'class', hint: 'As 3 árvores da sua classe, como no addon.' },
  {
    id: 'raids',
    type: 'checkbox',
    label: 'Selecione qual core se candidatar:',
    required: true,
    hint: 'Pode marcar mais de uma raid. Vermelho = selecionada; no addon amarelo = aplicação enviada e verde = escalado.',
    options: CORE_RAIDS.map(r => ({ value: String(r.id), label: r.name }))
  },
  { id: 'note', type: 'text', label: 'Observação', required: false, hint: 'Opcional — disponibilidade, experiência, etc.' }
];

const BRAZUG_CORES = [
  {
    id: 'velho',
    name: 'CORE do Velho',
    subtitle: 'Veteranos da BRAZUG — 1x 40 man, 2x 20 man e 4x 10 man',
    badge: '👴 CORE Sênior — Ativo',
    badgeClass: 'active',
    accent: '#c41e3a',          // Vermelho Horda
    accentGlow: 'rgba(196, 30, 58, 0.4)',
    gold: '#f7c14d',
    status: 'active',
    registrationOpen: true,
    formUrl: null,
    leaderName: 'Fkeall',
    description: 'O CORE do Velho é o grupo de veteranos da guilda BRAZUG, liderado por Velho do WoW (Core Leader) e Fkeall (Raid Leader). A organização segue o addon Core do Velho: 1 raid 40 man, 2 raids 20 man (#1 e #2) e 4 raids 10 man (#1 a #4). Aplique pelo site escolhendo função, especialização e as raids — igual ao addon.',
    features: [
      { icon: 'fa-crown', label: 'Core Leader', text: 'Velho do WoW' },
      { icon: 'fa-comments', label: 'Raid Leader', text: 'Fkeall' },
      { icon: 'fa-users', label: 'Raid 40 man', text: '1 raid de 40 jogadores — RL: Fkeall' },
      { icon: 'fa-layer-group', label: 'Raids 20 man', text: '2 raids (#1 RL: Fkeall | #2 RL: Sterftes)' },
      { icon: 'fa-layer-group', label: 'Raids 10 man', text: '4 raids (#1 RL: Fkeall | #2 RL: Sterftes | #3 e #4 RL: a definir)' },
      { icon: 'fa-user-graduate', label: 'Mentoria', text: 'Veteranos ajudam novos membros a entender mecânicas e sobrevivência no HC.' }
    ],
    requirement: 'Membro ativo da BRAZUG com histórico comprovado no Classic HC. Discord deve estar com o mesmo nick do WoW. Convite via liderança.',
    raids: CORE_RAIDS,
    classes: CORE_CLASSES,
    calendar: true,
    questions: VELHO_QUESTIONS
  },
  {
    id: 'pvp',
    name: 'CORE PVP',
    subtitle: 'Grupo focado em PVP e guerra mundial no WoW Classic Hardcore',
    badge: '🔒 CORE PVP — Inscrições Fechadas',
    badgeClass: 'active',
    accent: '#4f6b8a',          // Azul
    accentGlow: 'rgba(79, 107, 138, 0.4)',
    gold: '#a8c4d8',
    status: 'active',
    registrationOpen: false,
    formUrl: null,
    description: 'O CORE PVP é o grupo dedicado a confrontos entre facções, guerras mundo, BGs e arenas no Classic Hardcore.',
    features: [
      { icon: 'fa-crossed-swords', label: 'PVP Mundo', text: 'Confrontos entre facções no mundo aberto.' },
      { icon: 'fa-flag', label: 'BGs e Arenas', text: 'Organização de campos de batalha.' },
      { icon: 'fa-skull', label: 'Risco Permanente', text: 'Combate com risco permanente no HC.' }
    ],
    requirement: 'Membro ativo da BRAZUG. Discord deve estar com o mesmo nick do WoW.',
    questions: [
      { id: 'nick', type: 'text', label: 'Qual teu nick no WoW?', required: true, hint: 'Discord precisa estar o mesmo nick.' },
      { id: 'play_mode', type: 'radio', label: 'Pretende jogar o HC ou apenas o PVP?', required: true, options: ['Sim, vou jogar o HC', 'Não, apenas o PVP'] },
      { id: 'days', type: 'checkbox', label: 'Quais são seus dias da semana disponíveis para jogar?', required: true, options: ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'] },
      { id: 'times', type: 'radio', label: 'Quais os melhores horários para jogar?', required: true, options: ['20:00h - 22:00h', '21:00h - 23:00h', '22:00h - 00:00h'] },
      { id: 'role', type: 'radio', label: 'Qual função pretende exercer?', required: true, options: ['Tank', 'Healer', 'DPS'] },
      { id: 'class', type: 'text', label: 'Qual classe pretende criar?', required: true },
      { id: 'leader', type: 'radio', label: 'Tem interesse em ser líder de grupo?', required: true, options: ['Sim', 'Não'] }
    ]
  },
  {
    id: 'liga-sombras',
    name: 'CORE Liga das Sombras',
    subtitle: 'Grupo especializado em classes das sombras e furtividade',
    badge: '🌑 EM BREVE',
    badgeClass: 'soon',
    accent: '#8787ed',          // Roxo
    accentGlow: 'rgba(135, 135, 237, 0.4)',
    gold: '#a8c4d8',
    status: 'soon',
    formUrl: null,
    description: 'O CORE Liga das Sombras reunirá Ladinos, Bruxos e outras classes focadas em furtividade, controle e dano oculto.',
    features: [
      { icon: 'fa-user-ninja', label: 'Furtividade', text: 'Classes de sombras e disfarce.' },
      { icon: 'fa-mask', label: 'Controle', text: 'Controle de multidões e emboscadas.' },
      { icon: 'fa-bat', label: 'Dano Oculto', text: 'Maldições e dano sobre tempo.' }
    ],
    requirement: null
  },
  {
    id: 'tahaskk',
    name: 'CORE TAHASKK',
    subtitle: 'Grupo dedicado a classes de fogo e destruição',
    badge: '🔥 EM BREVE',
    badgeClass: 'soon',
    accent: '#ff7d0a',          // Fogo/Laranja
    accentGlow: 'rgba(255, 125, 10, 0.4)',
    gold: '#f7c14d',
    status: 'soon',
    formUrl: null,
    description: 'O CORE TAHASKK será dedicado a classes de fogo, destruição e dano explosivo para queimar os inimigos da Horda.',
    features: [
      { icon: 'fa-fire', label: 'Fogo e Destruição', text: 'Classes de dano explosivo.' },
      { icon: 'fa-bomb', label: 'Dano Explosivo', text: 'AOE e dano em área.' },
      { icon: 'fa-dragon', label: 'Poder Destrutivo', text: 'Raids e masmorras com fogo.' }
    ],
    requirement: null
  }
];

// Export para uso global
window.BRAZUG_CORES = BRAZUG_CORES;
window.CORE_CLASSES = CORE_CLASSES;
window.CORE_RAIDS = CORE_RAIDS;
