import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const fr: Dict = {
  chrome: {
    skip: "Aller au contenu",
    homeLabel: "Accueil Offdesk",
    navLabel: "Navigation principale",
    nav: {
      download: "Télécharger",
      how: "Architecture",
      away: "Accès distant",
      docs: "Docs",
      cli: "Agents & CLI",
    },
    discordLabel: "Offdesk sur Discord",
    githubLabel: "Offdesk sur GitHub",
    language: "Langue",
    languageLabel: "Langue : {name}. Choisir une autre langue",
    footer: {
      madeBy: "créé par {zalify}",
      tagline: "espace de travail d'agents IA auto-hébergé",
      gettingStarted: "Démarrer",
      tunnel: "Guide tunnel",
      security: "Sécurité",
      releases: "Notes de version",
    },
    copy: "Copier",
    copied: "Copié",
    copyFailed: "Appuyez sur ⌘C",
  },

  home: {
    title: "Offdesk — Votre équipe IA, loin du bureau",
    description:
      "Espace de travail d'agents IA auto-hébergé. Donnez à chaque agent un rôle, des règles et une mémoire — collaborez via fils en direct, tâches, documents, canvas et fichiers sur vos propres machines depuis desktop ou mobile.",
    hero: {
      badge: "Open Source · Espace IA Local-First",
      title: "Votre équipe IA, loin du bureau.",
      lead: "Transformez vos machines en espace de travail IA partagé. Donnez un rôle, des règles et une mémoire à chaque agent, puis pilotez conversations, tâches, documents et canvas sur ordinateur ou téléphone.",
      downloadMac: "Télécharger pour Mac",
      allDownloads: "Tous les téléchargements",
      copyInstallLabel: "Copier la commande d'installation",
      note: "Application Mac universelle signée et notarisée (Apple Silicon & Intel). Ou installez le Hub sur macOS/Linux en une ligne.",
      figcaption: "Aperçu interactif : basculez entre conversations d'agents, tâches, documents & canvas et machines connectées.",
    },
    workbench: {
      tabs: {
        chat: "Agents & Chat",
        tasks: "Tâches",
        docs: "Docs & Canvas",
        machines: "Machines & Fichiers",
      },
      spaceName: "Offdesk",
      online: "Hub en ligne · 3 machines",
      approvePrompt: "Publier Offdesk v0.51.0 sur TestFlight et Desktop ?",
      approveHint: "16 vérifications CI réussies · DMG notarisé + IPA iOS + APK Android prêts",
      approveBtn: "Approuver & Publier",
      approvedBtn: "Approuvé · En cours",
      holdBtn: "Mettre en attente",
      heldBtn: "En attente",
    },
    proofLabel: "En un coup d'œil",
    proof: [
      { key: "Dossiers Agents", value: "Rôle, règles et mémoire persistante" },
      { key: "Livrables", value: "Fils, docs, canvas et tableaux" },
      { key: "Multi-appareils", value: "macOS, Windows, Linux, iOS & Android" },
      { key: "Tout agent IA", value: "Claude Code, Codex, Gemini & OpenCode" },
      { key: "Auto-hébergé", value: "Hub SQLite local (MIT), cloud optionnel" },
    ],
    beats: {
      kicker: "Espace de travail",
      title: "Conçu pour collaborer avec vos agents loin du bureau.",
      items: [
        {
          label: "01 · Dossiers Agents",
          title: "Des coéquipiers avec rôle, règles et mémoire",
          body: "Organisez vos agents par Space. Chacun conserve son dossier — rôle, règles strictes et mémoire partagée — compatible avec Claude Code, Codex, Gemini CLI ou OpenCode.",
        },
        {
          label: "02 · Fils en direct & validations",
          title: "Pilotez l'avancement, pas des logs bruts",
          body: "Suivez étapes structurées et diffs. Lorsqu'un agent demande une décision, validez en un geste depuis votre téléphone.",
        },
        {
          label: "03 · Docs, Canvas & Tâches",
          title: "De vrais livrables dans un espace unifié",
          body: "Vos agents rédigent des specs, génèrent des canvas interactifs, mettent à jour vos tableaux et suivent les tâches — le tout synchronisé depuis votre Hub SQLite.",
        },
      ],
    },
    start: {
      title: "Prêt en trois étapes.",
      steps: [
        {
          label: "Étape 01",
          title: "Lancez le Hub sur macOS ou Linux",
          body: "Ouvrez l'application Mac sur la machine qui reste allumée et activez le Hub sans compte tiers. Sur Linux ou NAS, une seule ligne suffit :",
        },
        {
          label: "Étape 02",
          title: "Associez votre téléphone ou ouvrez le navigateur",
          body: 'Scannez le QR code chiffré depuis l\'app Offdesk iOS/Android pour le chiffrement de bout en bout, ou lancez <span class="inline-code">offdesk link</span> pour un accès web.',
        },
        {
          label: "Étape 03",
          title: "Créez un Space et invitez vos agents",
          body: "Ajoutez vos projets, configurez vos agents et déléguez. Fils, documents, fichiers et sessions restent actifs sur vos machines.",
        },
      ],
      readGuide: "Lire le guide Mac",
      iphone: "App iPhone",
      android: "App Android",
      orBrowser: "ou tout navigateur mobile",
    },
    download: {
      title: "Applications natives desktop, mobile et web.",
      lead: "L'app Mac sert à la fois de Hub local et de client natif. Windows, Linux, iPhone, Android et navigateurs se connectent au même Hub.",
      mac: {
        body: "DMG universel Apple Silicon & Intel, signé et notarisé. Hub sur un Mac allumé en continu, client partout ailleurs.",
        button: "Télécharger .dmg",
        meta: "macOS 11+ · Universel · .dmg",
      },
      windows: {
        body: "Client desktop natif connecté à votre Hub Mac ou Linux via LAN, tunnel chiffré ou offdesk.so.",
        button: "Télécharger .msi",
      },
      linux: {
        body: "Client desktop pour Linux. Pour héberger le Hub sur Linux, utilisez l'installeur en une ligne comme service.",
        button: "Télécharger .AppImage",
        meta: "x64 · .AppImage · .deb et .rpm sur {release}",
        release: "la page des versions",
      },
      iphone: {
        body: "App iOS native via TestFlight. Scannez le QR code de votre Hub pour une connexion chiffrée de bout en bout.",
        button: "Rejoindre TestFlight",
      },
      android: {
        body: 'APK signé. Prenez <span class="inline-code">arm64-v8a</span> sur un téléphone récent, ou <a href="/apk/universal">universal</a>.',
        button: "Télécharger APK",
      },
      cli: {
        title: "Hub, Node & CLI",
        body: "Binaires Rust pour serveurs, NAS et VPS. Linux et macOS, x64 et arm64.",
      },
    },
    how: {
      title: "Hub Rust local-first. Nœuds sortants. Clients natifs.",
      items: [
        {
          title: "Hub (SQLite + Sync)",
          body: "Serveur Rust (Axum + SQLite) intégrant l'interface Coss UI. Stocke Spaces, dossiers d'agents, fils, documents, canvas et tâches en local.",
        },
        {
          title: "Nœuds machines",
          body: "Sur chaque Mac, serveur Linux, NAS ou VPS. Connexion WebSocket sortante sans port ouvert, gardant vos fichiers et sessions d'agents actifs en local.",
        },
        {
          title: "Clients natifs & Web",
          body: "Coss UI et Tauri sur desktop, apps Swift/Android sur mobile et CLI Rust scriptable, avec appairage chiffré de bout en bout.",
        },
      ],
      note: "Votre code, vos clés et votre historique restent dans votre Hub SQLite. Sous l'interface structurée, les sessions locales persistantes survivent aux déconnexions.",
    },
    away: {
      title: "Privé sur votre LAN. Accessible partout.",
      body: [
        "Hébergez le Hub open-source sur Mac, Linux, NAS ou VPS. Les nœuds se connectent en sortie sans ouvrir de port routeur.",
        `Ajoutez Cloudflare Tunnel ou <a href="${repo}/blob/main/docs/setup-public.md#tailscale">Tailscale</a> pour un accès HTTPS sécurisé hors de chez vous.`,
        `Les apps Offdesk appairées chiffrent les échanges de bout en bout entre l'app et le Hub. Voir le <a href="${repo}/blob/main/docs/encrypted-connections.md">guide de chiffrement</a>.`,
      ],
      tunnelGuide: "Guide tunnel",
      lanSetup: "Config LAN",
      pairing: "Appairage chiffré",
      cloudSetup: "Docs relais cloud",
      homeTitle: "Auto-hébergement avec Cloudflare Tunnel",
      homeBody:
        'Pointez un tunnel Cloudflare vers <span class="inline-code">server:4317</span>, ajoutez le jeton dans <span class="inline-code">.env</span> puis lancez :',
      copyTunnelLabel: "Copier les commandes tunnel",
      homeAfter: "Scannez le QR code dans l'app Offdesk pour E2EE, ou configurez OAuth pour le navigateur.",
      cloudBadge: "Cloud optionnel",
      cloudBody:
        "Besoin de zéro configuration ? offdesk.so propose un relais chiffré géré et une synchronisation cloud optionnels. L'auto-hébergement ne demande aucun compte : Hub, Node et CLI sous licence MIT, apps sous FSL-1.1-MIT.",
    },
    more: {
      title: "Toutes vos machines, tous vos agents, dans votre poche.",
      machines: {
        title: "Unifiez toutes vos machines",
        body: "Mac Studio, serveur Linux, NAS, VPS : cliquez sur <strong>Add a machine</strong> et collez une ligne — fichiers, dépôts et agents apparaissent aussitôt.",
      },
      agents: {
        title: "Vos propres runtimes IA",
        body: "Utilisez vos abonnements existants, dotfiles locaux, serveurs MCP et worktrees Git sans compromis.",
        anyCli: "Tout CLI / MCP",
      },
      phone: {
        title: "Gardez le contrôle sur iPhone et Android",
        body: [
          "Relisez les livrables, inspectez fichiers et diffs, répondez aux décisions en un geste et changez de Space en déplacement.",
          `Besoin d'intervenir directement ? Ouvrez la session sous-jacente avec barre de raccourcis personnalisable (<a href="${repo}/blob/main/docs/terminal-keys.md">guide touches</a>).`,
          "<strong>iPhone &amp; iPad :</strong> via TestFlight. <strong>Android :</strong> APK signé avec mises à jour intégrées.",
        ],
        android: "Télécharger APK Android",
        universal: "APK universel",
        iphone: "iPhone · TestFlight",
        heroAlt: "Espace Offdesk sur ordinateur et mobile",
        iosAlt: "Application iPhone Offdesk connectée au Hub Mac",
        stillAlt: "Espace mobile Offdesk",
        caption: "Application mobile Offdesk connectée à un Hub Mac.",
      },
    },
    cli: {
      title: "CLI & outils MCP natifs pour agents autonomes.",
      lead: "Les agents interagissent nativement avec l'espace de travail via la CLI offdesk et MCP — gestion de tâches, rédaction de brouillons, questions structurées et mémoire — tout en conservant l'orchestration de sessions.",
      body: `Générez un jeton dédié par agent et révoquez-le individuellement à tout moment. <a href="${repo}/blob/main/SECURITY.md">Modèle de sécurité</a>`,
      copyLabel: "Copier l'exemple CLI",
    },
    compare: {
      title: "Comparatif",
      note: "Basé sur la documentation publique de chaque projet. Sources listées dans le README.",
      project: "Projet",
      columns: [
        "Espace & livrables",
        "Hub multi-machines",
        "Données & trafic",
        "Workflow Agent & CLI",
        "Auto-hébergé",
      ],
      rows: [
        ["Spaces, dossiers d'agents, fils, docs, canvas, tâches, fichiers + sessions", "Machines illimitées derrière un Hub", "Votre Hub SQLite (offdesk.so optionnel)", "CLI Workspace + MCP + orchestration", "Oui, Hub MIT + apps FSL"],
        ["Visualisation cloud de sessions Claude Code", "Sessions de plusieurs machines dans une liste", "Serveurs Anthropic", "Non documenté", "Non"],
        ["Terminal distant dans le navigateur", "Un serveur par machine", "LAN, Tailscale, Cloudflare", "Lance des commandes uniquement", "Oui, MIT"],
        ["Chat mobile autour de Claude & Codex", "Plusieurs machines via spawn", "Cloud éditeur par défaut, E2EE", "create / send / history / wait", "Optionnel, MIT"],
        ["Notifications & chat d'agents", "Plusieurs agents", "Cloud éditeur par défaut", "CLI et REST", "Optionnel, Apache-2.0"],
        ["Terminal & worktrees Git pour agents CLI", "Plusieurs via worktrees SSH", "Relais éditeur par défaut ou LAN", "Terminal create / send / read / wait", "Oui, MIT"],
      ],
    },
    close: {
      title: "Emmenez votre espace IA loin du bureau.",
      lead: "Installez Offdesk sur Mac ou Linux, configurez vos coéquipiers IA et continuez à livrer où que vous soyez.",
      iphone: "App iPhone",
      android: "App Android",
    },
  },

  tunnel: {
    title: "Offdesk derrière un Cloudflare Tunnel",
    description:
      "Accédez à votre hub Offdesk à la maison depuis n’importe où, sans ouvrir de port : la configuration complète d’un Cloudflare Tunnel pour ce terminal distant auto-hébergé.",
    heading: "Un Cloudflare Tunnel",
    lead: "Pour un hub sur un NAS ou un ordinateur fixe à la maison. <code>cloudflared</code> tourne à côté du hub et se connecte <em>en sortie</em> à Cloudflare, qui sert ensuite votre nom d’hôte en HTTPS. Pas de redirection de port, pas de DNS dynamique, pas de certificat à renouveler, et ça marche derrière du CGNAT, où rediriger un port n’est même pas possible.",
    intro: `Pour les connexions navigateur ordinaires, Cloudflare termine le HTTPS et peut lire le trafic des terminaux. L’appairage chiffré de l’App ajoute un chiffrement entre l’App et le Hub : le tunnel transporte alors du contenu de terminal chiffré. Suivez le <a href="${repo}/blob/main/docs/encrypted-connections.md">guide des connexions chiffrées</a> pour ce mode. Vous pouvez aussi utiliser un <a href="${repo}/blob/main/docs/setup-public.md#tailscale">tailnet</a> à la place : mêmes binaires, personne au milieu.`,
    needDomain: "Il vous faut un domaine sur un compte Cloudflare. Le plan gratuit suffit.",
    create: {
      title: "1. Créez le tunnel",
      body: "Tableau de bord Cloudflare Zero Trust → Networks → Tunnels → Create a tunnel → <strong>Cloudflared</strong>. Donnez-lui un nom, puis copiez le token affiché — la longue chaîne après <code>--token</code> dans la commande d’installation. Ce token est un identifiant secret : quiconque le détient peut servir du trafic en se faisant passer pour votre tunnel.",
      hostname: "Ajoutez un nom d’hôte public au tunnel :",
      field: "Champ",
      value: "Valeur",
      subdomain: "Subdomain / domain",
      serviceType: "Service type",
      url: "URL",
      after:
        "<code>server</code> est le nom de service du hub dans <code>docker-compose.yml</code> ; c’est ainsi que <code>cloudflared</code> le joint sur le réseau compose. Le trajet de Cloudflare à votre machine passe dans le tunnel ; celui de <code>cloudflared</code> au hub ne quitte jamais le réseau Docker, donc du HTTP simple y suffit.",
    },
    hub: {
      title: "2. Hub",
      envIntro: "<code>.env</code> à côté de <code>docker-compose.yml</code> :",
      secretPlaceholder: "sortie de : openssl rand -hex 32",
      tokenPlaceholder: "le token de l’étape 1",
      oauth: `Sur un hub exposé à Internet, la connexion passe par GitHub ou Google. Enregistrez les URL de callback OAuth exactement comme dans <a href="${repo}/blob/main/docs/setup-public.md#2-oauth-callback-urls">le guide VPS</a> — le hub les construit à partir de <code>OFFDESK_BASE_URL</code>, et un tunnel n’y change rien. Ensuite :`,
      profile:
        "C’est le profil <code>tunnel</code> qui démarre <code>cloudflared</code> ; sans lui, vous n’avez que le hub, toujours lié à <code>127.0.0.1:4317</code>. Vérifiez que les deux tournent :",
    },
    machines: {
      title: "3. Machines",
      body: "Ouvrez le hub dans un navigateur et choisissez <strong>Add host</strong> : il affiche une ligne avec un token d’enregistrement déjà rempli. Sur la machine que vous voulez atteindre :",
      after:
        "Une machine sur le même LAN que le hub passe quand même par Cloudflare, aller et retour. Si ça vous gêne, enregistrez-la plutôt avec l’adresse LAN du hub — l’agent de la machine a seulement besoin de joindre le hub, et peu lui importe que votre téléphone joigne ce même hub sous un autre nom.",
    },
    notes: {
      title: "Remarques",
      items: [
        "<strong>La connexion est ouverte à quiconque trouve l’URL</strong>, comme avec la voie VPS : n’importe quel compte GitHub ou Google peut créer un compte sur votre hub. Il n’y a pas de liste d’autorisation. Cloudflare Access peut placer une seconde connexion devant tout le nom d’hôte, mais tout ce qui n’est pas un navigateur — <code>offdesk-node</code>, la CLI, l’app Android — a alors besoin de son propre token de service Access, et l’agent de la machine n’a nulle part où le mettre. Limitez la politique Access aux chemins du navigateur, ou laissez-la de côté et comptez sur la connexion propre au hub.",
        "<strong>Les WebSockets de longue durée ne posent pas de problème.</strong> Les agents des machines envoient un ping toutes les 30 secondes et les navigateurs pinguent au niveau applicatif : les délais d’inactivité en chemin ne coupent donc pas les terminaux en silence.",
        "<strong>N’utilisez pas de quick tunnel</strong> (<code>cloudflared tunnel --url</code>, les noms d’hôte <code>*.trycloudflare.com</code>) pour autre chose qu’une démo. Le nom d’hôte change à chaque redémarrage, ce qui invalide vos URL de callback OAuth, chaque machine enregistrée et tout téléphone qui a gardé l’ancien.",
      ],
    },
    others: `Les deux autres voies — un VPS derrière Caddy, et Tailscale — avec les compromis entre les trois : <a href="${repo}/blob/main/docs/setup-public.md">docs/setup-public.md</a>.`,
  },

  mac: {
    title: "Votre premier terminal, depuis un Mac",
    description: "Guide illustré de captures d’écran pour installer Offdesk sur un Mac, ouvrir votre premier terminal et connecter votre téléphone.",
    eyebrow: "Premiers pas · macOS",
    lead: "Faites du Mac qui reste allumé votre hub. Ouvrez ensuite son terminal depuis votre téléphone. Commencez avec les deux appareils sur le même réseau local.",
    preview: "À propos des captures d’écran",
    previewText:
      "Ces captures viennent de notre test de la 0.6.4-rc.1 sur un Mac Mini. La version stable actuelle inclut un appairage du téléphone et une configuration de l’accès distant mis à jour. Les instructions ci-dessous suivent la nouvelle version ; les anciennes captures gardent leurs libellés RC et leur mise en page. Le panneau d’appairage sépare désormais Offdesk App et Browser access. Le bouton de téléchargement fournit la version stable.",
    download: "Télécharger pour Mac",
    phone: "Obtenir l’app mobile",
    contents: "Sur cette page",
    stepLabel: "étape {n}",
    openScreenshot: "Ouvrir la capture en entier",
    before: "Avant de commencer",
    needs: [
      "Un Mac qui peut rester allumé et connecté, et son compte de session macOS.",
      "Votre téléphone et votre Mac sur le même réseau local. Un Mac en filaire et un téléphone sur le Wi-Fi du même routeur, ça marche aussi.",
      "Offdesk sur votre téléphone : TestFlight pour iPhone / iPad, ou l’APK Android de ce site.",
    ],
    terms:
      "Le Hub gère les connexions ; le Node rend les terminaux d’une machine accessibles. Choisir ce Mac comme Hub installe les deux. La configuration normale de l’App n’a besoin ni d’une commande install.sh séparée ni de Docker.",
    steps: {
      install: {
        title: "1. Installez l’app Mac",
        body: "Récupérez l’image disque sur la <a href='/mac'>page de téléchargement Mac</a>. Ouvrez le DMG, glissez Offdesk dans Applications, puis ouvrez la copie installée. Ne continuez pas à la lancer depuis l’image disque montée.",
        extra:
          "Un compte macOS standard peut avoir besoin du mot de passe d’un administrateur pour écrire dans le dossier Applications du système. Vous pouvez aussi utiliser un dossier Applications dans votre dossier personnel. La mention RC sur la capture désigne notre build de test.",
        alt: "La fenêtre de l’image disque Mac, avec Offdesk RC et un raccourci vers le dossier Applications.",
        caption: "Glissez l’app dans Applications, puis lancez la copie installée.",
      },
      choose: {
        title: "2. Faites de ce Mac le hub",
        body: "À l’écran <strong>Which machine is this?</strong>, choisissez <strong>The one that stays on → Set this machine up</strong>. C’est le bon choix si vous voulez que votre téléphone atteigne des terminaux qui tournent sur ce Mac.",
        extra:
          "Choisissez <strong>Just connecting</strong> seulement si vous avez déjà un Hub ailleurs et voulez utiliser ce Mac comme client. Vous n’avez pas besoin de créer de compte pour cette configuration locale.",
      },
      ready: {
        title: "3. Laissez le Mac finir sa préparation",
        body: "La configuration mise à jour vérifie quatre choses avant d’afficher l’écran de connexion du téléphone. Une adresse affichée à l’écran ne prouve pas à elle seule que la configuration est terminée.",
        checks: [
          "Le Hub tourne et répond.",
          "Ce Mac est enregistré auprès du Hub.",
          "Le Node local est en ligne.",
          "L’outil de terminal, tmux, est disponible.",
        ],
        extra:
          "Une fois prêt, vous verrez <strong>Connect your phone</strong>. Choisissez <strong>Pair an encrypted device</strong> pour générer le code d’appairage. Si une vérification échoue, utilisez l’action de nouvel essai sur l’écran de configuration. Si macOS demande si Offdesk peut accepter des connexions entrantes, autorisez-le sur le Mac que votre téléphone doit atteindre.",
      },
      terminal: {
        title: "4. Ouvrez votre premier terminal",
        body: "Choisissez <strong>Open my terminal</strong>. Si vous voyez <strong>No terminals yet</strong>, regardez la commande en haut à droite : si elle indique <strong>Watching / Viewing</strong>, cliquez dessus pour prendre la main, puis choisissez <strong>Start terminal</strong>. Si un autre appareil a déjà la main, assurez-vous de vouloir la reprendre.",
        extra:
          "Tapez cette ligne et appuyez sur Entrée. Les mêmes mots devraient s’afficher juste en dessous. Les commandes s’exécutent sur votre Mac, même quand vous les tapez sur votre téléphone.",
        alt: "Offdesk exécutant echo hello from offdesk dans le shell Mac du compte de test, avec hello from offdesk renvoyé en dessous.",
        caption: "Un vrai shell, avec entrée et sortie fonctionnelles. L’état du contrôle détermine si vous pouvez créer un terminal ou taper.",
      },
      phone: {
        title: "5. Scannez depuis l’app mobile",
        body: "Sur le Mac, choisissez <strong>Phone</strong> ou <strong>Show me</strong> pour ouvrir le panneau de connexion. Sélectionnez <strong>Offdesk App · Recommended</strong>, puis <strong>Pair an encrypted device</strong>. Dans l’écran de connexion de l’App sur le téléphone, choisissez <strong>Scan QR Code</strong> et scannez le code d’appairage chiffré qui vient d’être généré. Autorisez l’accès à l’appareil photo quand on vous le demande.",
        extra:
          "<strong>Browser access</strong> fournit un code de connexion que l’appareil photo du téléphone peut ouvrir dans un navigateur. <strong>Offdesk App</strong> génère un code d’appairage chiffré pour le scanner de l’App. Choisissez un seul mode ; inutile de scanner les deux codes. Générez un nouveau code d’appairage sur le Mac s’il expire.",
        alt: "Le panneau de connexion du téléphone sur le Mac, avec une adresse locale, des liens vers l’app mobile et Pair an encrypted device ; le code et le lien de connexion sont masqués.",
        caption: "L’ancienne capture masque son code et son lien de connexion. Dans la 0.7.1, sélectionnez Offdesk App et générez votre propre code d’appairage.",
        after:
          "Après l’appairage, cherchez ce Mac et son terminal. S’il n’y a aucun terminal à sélectionner, créez-en un sur le Mac comme à l’étape précédente. Essayez une commande courte depuis le téléphone, puis quittez et rouvrez l’App mobile pour vérifier qu’elle se reconnecte.",
      },
      return: {
        title: "6. Fermez l’app. Retrouvez votre terminal.",
        body: "Quitter l’App Mac laisse les services Hub et Node tourner en arrière-plan. Rouvrir l’App vous ramène au terminal. Quitter l’App, ce n’est pas la même chose que mettre le Mac en veille, l’éteindre ou fermer la session macOS.",
        extra:
          "Gardez le Mac allumé, avec la session ouverte et connecté au réseau. Une adresse locale fonctionne sur ce réseau ; configurez l’accès distant séparément quand vous serez prêt à utiliser Offdesk hors de chez vous. Scanner un code ne rend pas une adresse locale joignable depuis Internet.",
      },
      cloud: {
        title: "7. Optionnel : hors de chez vous avec votre compte Offdesk",
        body: "L’accès distant via Offdesk (offdesk.so) est actuellement une bêta sur invitation. Connectez-vous et utilisez votre invitation sur <a href='https://offdesk.so'>offdesk.so</a>. Sur le Mac, choisissez <strong>Set up remote access</strong>, suivez les étapes de connexion et vérifiez l’autorisation de l’ordinateur. Une fois l’adresse distante prête, appairez votre téléphone avec le mode Offdesk App.",
        extra:
          "Pour le parcours complet d’un nouvel utilisateur, installez les dernières apps stables macOS et Android depuis ce site. iOS est distribué via TestFlight ; les builds disponibles dépendent de votre groupe de test. Après la configuration, coupez le Wi-Fi du téléphone et vérifiez le terminal en données mobiles pendant que le Mac reste en ligne. Un téléphone appairé ouvre <strong>Hub &amp; connection</strong> depuis son titre. En réseau local, vous pouvez vous passer du compte Offdesk et des invitations.",
      },
    },
    trouble: "Si votre écran est différent",
    faqs: [
      [
        "Connect a machine / Generate a token",
        "Le Hub n’a pas encore de machine utilisable ; votre téléphone n’a pas besoin de devenir un hôte. Vérifiez d’abord la configuration sur le Mac. Pour l’ancien problème de la 0.6.3, une récupération manuelle consiste à choisir Generate a token sur ce Mac et à exécuter la commande générée en entier dans le Terminal système de ce même Mac. C’est une voie de récupération pour l’ancienne version, pas une étape obligatoire de l’installation normale.",
      ],
      [
        "Le scan ouvre une page de connexion, ou l’adresse IP seule ne suffit pas à se connecter",
        "Une adresse seule ne contient aucun identifiant de connexion. Utilisez le lien de connexion complet ou son QR code ordinaire pour vous connecter dans le navigateur. Utilisez le scanner de l’App avec le code d’appairage chiffré pour l’appairage chiffré. Ne publiez pas les liens de connexion complets ni les QR codes dans des discussions partagées.",
      ],
      [
        "Le téléphone ne se connecte pas, ou l’écran reste vide",
        "Vérifiez que les deux appareils sont sur le même réseau local et que l’adresse choisie est joignable depuis le téléphone. Un Wi-Fi invité peut isoler les appareils. Confirmez que le terminal fonctionne sur le Mac et vérifiez l’autorisation réseau local du téléphone. Si l’écran reste noir après le scan, quittez et rouvrez l’App, puis signalez la version de l’App, le modèle du téléphone et les étapes suivies. Il ne devrait pas être nécessaire de rouvrir l’App à chaque fois.",
      ],
    ] as [string, string][],
    tested: "Qu’avons-nous vraiment testé ?",
    testedIntro:
      "Le 7 septembre 2026, nous avons testé sur un Mac Mini avec un nouveau compte standard, offdesk-test, sans configuration ni service Offdesk et sans aucun script d’installation lancé au préalable. C’était un compte utilisateur vierge, pas un Mac réinitialisé aux réglages d’usine. Le 10 septembre, nous avons sauvegardé puis réinitialisé la configuration App/Hub de ce compte de test, et vérifié dans la 0.7.1-rc.1 la configuration automatique, la génération du code chiffré, la saisie dans le terminal et la réouverture. Ce second test a conservé les outils système, l’état du navigateur et les anciennes sessions tmux.",
    passed: [
      "Téléchargement du DMG, glisser-déposer dans le dossier Applications de l’utilisateur, et lancement depuis le Finder.",
      "Installation automatique du Hub / Node, enregistrement de la machine, vérifications de la connexion en direct et de tmux, puis affichage d’un QR code renseigné.",
      "Entrée et sortie dans un vrai terminal.",
      "Persistance du terminal après avoir quitté et rouvert l’App, et reconnexion après le redémarrage du seul Hub de test.",
    ],
    pending:
      "Pas encore fait lors de ce test : le scan avec un vrai téléphone et la réouverture à froid, la déconnexion/reconnexion de l’utilisateur de test, et l’acceptation par Gatekeeper du paquet de production signé et notarisé. L’utilisateur a autorisé le premier lancement de la RC ; cela ne prouve pas l’acceptation de la distribution de production.",
    known:
      "Nous avons aussi reproduit un manque dans la prise en main : Watching masque l’action Start terminal. L’étape 4 inclut l’action de prise de contrôle pour que vous sachiez clairement quoi faire ensuite.",
    next: "Pour aller plus loin",
    nextText: "Familiarisez-vous d’abord avec le réseau local, puis lisez la doc sur les connexions chiffrées et l’accès distant.",
    encryption: "Connexions chiffrées",
    lan: "Dépannage du réseau local",
    allDocs: "Toute la documentation technique",
  },
};

export default fr;
