import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const es: Dict = {
  chrome: {
    "skip": "Ir al contenido",
    "homeLabel": "Inicio de Offdesk",
    "navLabel": "Navegación principal",
    "nav": {
      "download": "Descargar",
      "how": "Funciones",
      "away": "Privacidad",
      "docs": "Guía",
      "cli": "Desarrolladores"
    },
    "discordLabel": "Offdesk en Discord",
    "githubLabel": "Offdesk en GitHub",
    "language": "Idioma",
    "languageLabel": "Idioma: {name}. Elegir otro idioma",
    "footer": {
      "madeBy": "hecho por {zalify}",
      "tagline": "el espacio de trabajo para ti y tu equipo de IA",
      "gettingStarted": "Guía de Mac",
      "tunnel": "Acceso remoto",
      "security": "Seguridad",
      "releases": "Versiones"
    },
    "copy": "Copiar",
    "copied": "Copiado",
    "copyFailed": "⌘C"
  },

  home: {
    "title": "Offdesk — Donde tú y tu equipo de IA trabajan juntos",
    "description": "Chatea con compañeros de IA, organiza proyectos en Spaces, crea documentos, lienzos y tareas, y aprueba decisiones desde tu teléfono — todo en privado en tu propio ordenador.",
    "hero": {
      "badge": "Gratis y Open Source · Mac, iPhone, Android y Web",
      "title": "Donde tú y tu equipo de IA trabajan juntos.",
      "lead": "Chatea con compañeros de IA, organiza proyectos en Spaces, revisa documentos y lienzos visuales, y aprueba decisiones clave desde tu teléfono — todo funcionando en privado en tu ordenador.",
      "downloadMac": "Descargar para Mac",
      "allDownloads": "Todas las plataformas",
      "copyInstallLabel": "Copy install command",
      "note": "Gratis para empezar · Sin cuenta en la nube · Funciona en Mac, Windows, Linux, iPhone y Android",
      "figcaption": "Vista interactiva: cambia entre Chat, Tareas, Docs y Canvas, y En movimiento."
    },
    "workbench": {
      "tabs": {
        "chat": "Chat de equipo",
        "tasks": "Tareas",
        "docs": "Docs y Canvas",
        "machines": "En movimiento"
      },
      "spaceName": "Lanzamiento",
      "online": "3 compañeros IA activos",
      "approvePrompt": "¿Listo para compartir el Plan de Lanzamiento Q2 con el equipo?",
      "approveHint": "Maya actualizó el brief, calendario y FAQ · 2 diseños adjuntos",
      "approveBtn": "Aprobar y compartir",
      "approvedBtn": "Compartido",
      "holdBtn": "Dejar nota",
      "heldBtn": "En revisión",
      "chatMsg1": "Finished the Q2 launch brief and polished the homepage story.",
      "chatMsg1Tag": "Doc ready",
      "chatMsg2": "Updated the visual concept board with 3 clean layout options.",
      "chatMsg2Tag": "Canvas",
      "sidebarSpaces": "Spaces",
      "sidebarTeammates": "AI Teammates",
      "roleProduct": "Product",
      "roleDesign": "Design",
      "roleEng": "Engineering",
      "tasksHeader": "Q2 Launch · Tasks",
      "task1": "Finalize Q2 launch announcement",
      "task2": "Review homepage visual mockups",
      "task3": "Prepare customer onboarding FAQ",
      "task4": "Open beta invites to waitlist",
      "docTitle": "Q2 Product Launch Brief",
      "docSummary": "A single shared plan covering positioning, launch assets, customer messaging, and rollout milestones—kept up to date by your AI teammates.",
      "canvasTitle": "Visual Concept Board",
      "mobileTitle": "Synced to your phone",
      "mobileCardTitle": "Open beta to 500 waitlist users?",
      "mobileCardHint": "Asked by Maya · 2m ago"
    },
    "proofLabel": "Why teams choose Offdesk",
    "proof": [
      {
        "key": "Spaces",
        "value": "Organize every project cleanly"
      },
      {
        "key": "AI Teammates",
        "value": "Clear roles, rules & memory"
      },
      {
        "key": "Docs & Canvases",
        "value": "Real deliverables, not just chat"
      },
      {
        "key": "Phone Ready",
        "value": "Review and approve anywhere"
      },
      {
        "key": "Private",
        "value": "Runs on your own computer"
      }
    ],
    "beats": {
      "kicker": "Todo en un espacio sereno",
      "title": "Tan familiar como Slack y Notion — hecho para trabajar con IA.",
      "items": [
        {
          "label": "Spaces y equipo",
          "title": "Da a cada compañero de IA un rol claro",
          "body": "Crea perfiles de producto, diseño, investigación o ingeniería con sus reglas y memoria persistente."
        },
        {
          "label": "Docs, lienzos y tareas",
          "title": "Convierte chats en entregables reales",
          "body": "Deja de copiar y pegar desde el chat: documentos, lienzos visuales, tablas y tareas viven juntos en el mismo espacio."
        },
        {
          "label": "Fuera del escritorio",
          "title": "Aléjate del escritorio sin perder el ritmo",
          "body": "Empieza un proyecto antes de comer y revisa borradores o aprueba con un toque desde iPhone o Android."
        }
      ]
    },
    "start": {
      "title": "Listo en dos minutos.",
      "steps": [
        {
          "label": "Step 1",
          "title": "Open Offdesk on your Mac",
          "body": "Download the Mac app and click Get Started. Offdesk sets up your private workspace right on your computer—no server setup, no cloud account needed."
        },
        {
          "label": "Step 2",
          "title": "Connect your phone with one scan",
          "body": "Open the Offdesk iPhone or Android app and scan the QR code on your Mac. Your devices connect directly with automatic end-to-end encryption."
        },
        {
          "label": "Step 3",
          "title": "Create a Space and start collaborating",
          "body": "Bring your existing Claude, OpenAI, or Gemini accounts, add a project folder or goal, and let your AI teammates start drafting, organizing, and shipping."
        }
      ],
      "readGuide": "Ver guía de Mac",
      "iphone": "App iPhone",
      "android": "App Android",
      "orBrowser": "o abre desde el navegador"
    },
    "download": {
      "title": "Un solo espacio en todos tus dispositivos.",
      "lead": "Start on your Mac, then stay in sync from Windows, Linux, iPhone, Android, or any browser.",
      "mac": {
        "body": "The easiest way to start. Runs your private workspace on your Mac and works as your desktop app everywhere else.",
        "button": "Descargar para Mac",
        "meta": "macOS 11+ · Apple silicon & Intel"
      },
      "windows": {
        "body": "Native Windows desktop app that connects seamlessly to your workspace.",
        "button": "Descargar para Windows"
      },
      "linux": {
        "body": "Desktop app for Linux, or host your workspace on any Linux computer or home server.",
        "button": "Descargar para Linux",
        "meta": "AppImage · .deb & .rpm on {release}",
        "release": "Releases"
      },
      "iphone": {
        "body": "Review drafts, chat with teammates, and approve decisions on the go via TestFlight.",
        "button": "Probar en iPhone"
      },
      "android": {
        "body": "Native Android app with built-in updates. Download the <a href=\"/apk/universal\">universal APK</a> if unsure.",
        "button": "Descargar para Android"
      },
      "cli": {
        "title": "Headless Server & CLI",
        "body": "Prefer running on a Linux server, NAS, or VPS? Install the lightweight open-source server in one line."
      }
    },
    "how": {
      "title": "Privado por diseño. Sencillo cada día.",
      "items": [
        {
          "title": "Your files stay on your computer",
          "body": "Unlike cloud-only tools, your workspace, notes, tasks, and project files live in a private local database on your own machine—you always own your data."
        },
        {
          "title": "Works with the AI you already pay for",
          "body": "Connect Claude, Codex, Gemini, OpenCode, or any CLI assistant using your own subscriptions. Switch models anytime without losing your Spaces, docs, or memory."
        },
        {
          "title": "Encrypted sync to your phone",
          "body": "When you pair your iPhone or Android app via QR code, everything between your phone and computer is end-to-end encrypted."
        }
      ],
      "note": "Want zero network setup when traveling? Optional offdesk.so cloud relay keeps your phone connected anywhere while keeping your files local."
    },
    "away": {
      "title": "Para desarrolladores y autoalojamiento.",
      "body": [
        "Under the calm workspace sits a fast, open-source Rust engine (MIT) with local SQLite storage, outbound WebSocket machine nodes, and full CLI + MCP tooling.",
        "Access your home workspace anywhere with Cloudflare Tunnel, <a href=\"https://github.com/zalify/offdesk/blob/main/docs/setup-public.md#tailscale\">Tailscale</a>, or our optional <a href=\"https://github.com/zalify/offdesk/blob/main/docs/managed-connections.md\">encrypted cloud relay</a>.",
        "Paired apps keep traffic <a href=\"https://github.com/zalify/offdesk/blob/main/docs/encrypted-connections.md\">end-to-end encrypted</a> even across third-party tunnels."
      ],
      "tunnelGuide": "Tunnel guide",
      "lanSetup": "LAN setup",
      "pairing": "Encryption model",
      "cloudSetup": "Cloud relay",
      "homeTitle": "Self-host with Docker & Cloudflare Tunnel",
      "homeBody": "Point a tunnel at <span class=\"inline-code\">server:4317</span>, add your token to <span class=\"inline-code\">.env</span>, and run:",
      "copyTunnelLabel": "Copy tunnel commands",
      "homeAfter": "Or run the single-line Rust installer on any macOS or Linux machine.",
      "cloudBadge": "Optional",
      "cloudBody": "Self-hosting never requires an account. Hosted offdesk.so is purely optional if you want zero-config remote relay and team cloud sync."
    },
    "more": {
      "title": "Lleva tu espacio de trabajo contigo.",
      "machines": {
        "title": "Connect more computers anytime",
        "body": "Have a Mac at home and a Linux workstation at the office? Add another computer in one step and reach all your folders and AI teammates in one place."
      },
      "agents": {
        "title": "Bring the AI tools you love",
        "body": "Keep using your favorite AI subscriptions and tools—Offdesk brings them together in one calm interface.",
        "anyCli": "And more"
      },
      "phone": {
        "title": "Start at your desk. Finish from your phone.",
        "body": [
          "Read clean summaries, review visual canvases and documents, check task progress, and tap once when a teammate asks for your input.",
          "Whether you are grabbing coffee, commuting, or away from your laptop, your AI team never gets stuck waiting for you.",
          "<strong>iPhone &amp; iPad:</strong> install in seconds via TestFlight. <strong>Android:</strong> direct signed APK with automatic update checks."
        ],
        "android": "Download Android",
        "universal": "Universal APK",
        "iphone": "Get iPhone Beta",
        "heroAlt": "Offdesk running on desktop and phone",
        "iosAlt": "Offdesk iPhone app connected to a workspace",
        "stillAlt": "Offdesk mobile workspace",
        "caption": "Offdesk on iPhone—connected privately to your computer."
      }
    },
    "cli": {
      "title": "Scriptable CLI & MCP for power users.",
      "lead": "AI agents and custom workflows can create tasks, publish docs, ask structured questions, and save team memory directly via the offdesk CLI and MCP.",
      "body": "Scoped per-agent tokens can be revoked anytime. <a href=\"https://github.com/zalify/offdesk/blob/main/SECURITY.md\">Read security model</a>",
      "copyLabel": "Copy CLI example"
    },
    "compare": {
      "title": "How Offdesk compares",
      "note": "Designed as a full collaborative AI workspace—not just a remote shell or single-vendor chat.",
      "project": "Product",
      "columns": [
        "What it gives you",
        "Mobile experience",
        "Your data",
        "Works with",
        "Open & self-hosted"
      ],
      "rows": [
        [
          "Spaces, AI teammates, chat, docs, canvases, tasks & files",
          "Native iPhone & Android apps (E2EE)",
          "Private on your computer (optional cloud)",
          "Claude, Codex, Gemini, OpenCode & more",
          "Yes (MIT Hub + FSL apps)"
        ],
        [
          "Cloud viewer for Claude sessions",
          "Web / Claude app",
          "Vendor cloud",
          "Claude Code only",
          "No"
        ],
        [
          "Remote terminal in a browser",
          "Mobile browser terminal",
          "Self-hosted per machine",
          "Terminal commands",
          "Yes (MIT)"
        ],
        [
          "Mobile chat wrapper for coding CLIs",
          "Mobile app",
          "Vendor cloud by default",
          "Claude & Codex",
          "Optional (MIT)"
        ],
        [
          "Agent status alerts & chat",
          "Mobile & web alerts",
          "Vendor cloud by default",
          "Supported agents",
          "Optional (Apache-2.0)"
        ],
        [
          "Terminal & git worktree manager",
          "Desktop focused",
          "Relay or LAN",
          "CLI agents",
          "Yes (MIT)"
        ]
      ]
    },
    "close": {
      "title": "Una forma más serena de trabajar con IA.",
      "lead": "Descarga Offdesk gratis, prepara tu equipo de IA en minutos y sigue avanzando desde cualquier lugar.",
      "iphone": "Beta iPhone",
      "android": "APK Android"
    }
  },

  tunnel: {
    title: "Offdesk detrás de un Cloudflare Tunnel",
    description:
      "Accede a tu hub de casa desde cualquier lugar sin abrir puertos: la configuración completa de Cloudflare Tunnel para Offdesk, la terminal remota autoalojada.",
    heading: "Un Cloudflare Tunnel",
    lead: "Para un hub en un NAS o un equipo de escritorio en casa. <code>cloudflared</code> se ejecuta junto al hub y se conecta <em>hacia fuera</em> a Cloudflare, que luego sirve tu nombre de host por HTTPS. Sin redirección de puertos, sin DNS dinámico, sin certificados que renovar, y funciona detrás de CGNAT, donde ni siquiera es posible redirigir un puerto.",
    intro: `En las conexiones normales por navegador, Cloudflare termina el HTTPS y puede leer el tráfico de la terminal. El emparejamiento cifrado de la App añade cifrado entre la App y el Hub, así que el túnel transporta contenido de terminal cifrado. Para ese modo, sigue la <a href="${repo}/blob/main/docs/encrypted-connections.md">guía de conexiones cifradas</a>. También puedes usar una <a href="${repo}/blob/main/docs/setup-public.md#tailscale">tailnet</a>: los mismos binarios, sin nadie en medio.`,
    needDomain: "Necesitas un dominio en una cuenta de Cloudflare. Basta con el plan gratuito.",
    create: {
      title: "1. Crea el túnel",
      body: "Panel de Cloudflare Zero Trust → Networks → Tunnels → Create a tunnel → <strong>Cloudflared</strong>. Ponle nombre y copia el token que te muestra: la cadena larga que va después de <code>--token</code> en el comando de instalación. Ese token es una credencial: quien lo tenga puede servir tráfico como si fuera tu túnel.",
      hostname: "Añade un nombre de host público al túnel:",
      field: "Campo",
      value: "Valor",
      subdomain: "Subdomain / domain",
      serviceType: "Service type",
      url: "URL",
      after:
        "<code>server</code> es el nombre de servicio del hub en <code>docker-compose.yml</code>; así es como <code>cloudflared</code> lo alcanza por la red de compose. El tramo de Cloudflare a tu máquina va dentro del túnel; el tramo de <code>cloudflared</code> al hub nunca sale de la red de Docker, así que ahí basta con HTTP sin cifrar.",
    },
    hub: {
      title: "2. Hub",
      envIntro: "<code>.env</code> junto a <code>docker-compose.yml</code>:",
      // Placeholders inside the .env example; the angle brackets are added
      // by the template.
      secretPlaceholder: "salida de: openssl rand -hex 32",
      tokenPlaceholder: "el token del paso 1",
      oauth: `En un hub expuesto a internet, el inicio de sesión se hace con GitHub o Google. Registra las URL de callback de OAuth exactamente como en <a href="${repo}/blob/main/docs/setup-public.md#2-oauth-callback-urls">la guía del VPS</a>: el hub las construye a partir de <code>OFFDESK_BASE_URL</code>, y un túnel no cambia nada de eso. Después:`,
      profile:
        "El perfil <code>tunnel</code> es el que inicia <code>cloudflared</code>; sin él solo tienes el hub, que sigue escuchando en <code>127.0.0.1:4317</code>. Comprueba que ambos estén activos:",
    },
    machines: {
      title: "3. Máquinas",
      body: "Abre el hub en un navegador y elige <strong>Add host</strong>: muestra una línea con un token de registro ya incluido. En la máquina a la que quieres llegar:",
      after:
        "Una máquina en la misma LAN que el hub igualmente sale a Cloudflare y vuelve. Si eso te molesta, regístrala con la dirección LAN del hub: el agente de la máquina solo necesita llegar al hub, y le da igual que tu teléfono llegue al mismo hub con otro nombre.",
    },
    notes: {
      title: "Notas",
      items: [
        "<strong>Cualquiera que encuentre la URL puede iniciar sesión</strong>, igual que con un VPS: cualquier cuenta de GitHub o Google puede crear una cuenta en tu hub. No hay lista de permitidos. Cloudflare Access puede poner un segundo inicio de sesión delante de todo el nombre de host, pero entonces todo lo que no es un navegador —<code>offdesk-node</code>, la CLI, la app de Android— necesita su propio token de servicio de Access, y el agente de la máquina no tiene dónde ponerlo. O limitas la política de Access a las rutas del navegador, o la dejas desactivada y confías en el inicio de sesión del propio hub.",
        "<strong>Los WebSockets de larga duración no son un problema.</strong> Los agentes de las máquinas envían un ping cada 30 segundos y los navegadores hacen ping en la capa de aplicación, así que los tiempos de espera por inactividad a lo largo del camino no cortan las terminales sin avisar.",
        "<strong>No uses un quick tunnel</strong> (<code>cloudflared tunnel --url</code>, los nombres de host <code>*.trycloudflare.com</code>) para nada que no sea una demo. El nombre de host cambia en cada reinicio, lo que invalida tus URL de callback de OAuth, cada máquina registrada y cualquier teléfono que tenga guardado el anterior.",
      ],
    },
    others: `Las otras dos vías —un VPS detrás de Caddy, y Tailscale— con las ventajas y desventajas de las tres: <a href="${repo}/blob/main/docs/setup-public.md">docs/setup-public.md</a>.`,
  },

  mac: {
    title: "Tu primera terminal, desde un Mac",
    description:
      "Guía con capturas de pantalla para instalar Offdesk en un Mac, abrir tu primera terminal remota y conectar tu teléfono, paso a paso.",
    eyebrow: "Primeros pasos · macOS",
    lead: "Convierte en tu hub el Mac que se queda encendido. Después, abre su terminal desde tu teléfono. Empieza con ambos dispositivos en la misma red local.",
    preview: "Sobre las capturas",
    previewText:
      "Estas capturas son de nuestra prueba de 0.6.4-rc.1 en un Mac Mini. La versión estable actual incluye el emparejamiento del teléfono y la configuración del acceso remoto actualizados. Las instrucciones siguen la nueva versión; las capturas antiguas conservan sus etiquetas de RC y su diseño. El panel de emparejamiento ahora separa Offdesk App de Browser access. El botón de descarga ofrece la versión estable.",
    download: "Descargar para Mac",
    phone: "Consigue la app del teléfono",
    contents: "En esta página",
    stepLabel: "paso {n}",
    openScreenshot: "Abrir la captura completa",
    before: "Antes de empezar",
    needs: [
      "Un Mac que pueda quedarse encendido y conectado, y su cuenta de usuario de macOS.",
      "Tu teléfono y tu Mac en la misma red local. También funciona un Mac conectado por cable con un teléfono conectado por Wi-Fi al mismo router.",
      "Offdesk en tu teléfono: TestFlight para iPhone / iPad, o el APK de Android de este sitio.",
    ],
    terms:
      "El Hub gestiona las conexiones; el Node pone a disposición las terminales de una máquina. Elegir este Mac como Hub instala ambos. La configuración normal de la App no necesita un comando install.sh aparte ni Docker.",
    // Each step's title starts with its number, "1. …": the template splits
    // it into the step label and the heading.
    steps: {
      install: {
        title: "1. Instala la app de Mac",
        body: "Descarga la imagen de disco desde la <a href='/mac'>página de descarga para Mac</a>. Abre el DMG, arrastra Offdesk a Aplicaciones y abre la copia instalada. No la sigas ejecutando desde la imagen de disco montada.",
        extra:
          "Una cuenta estándar de macOS puede necesitar la contraseña de un administrador para escribir en la carpeta Aplicaciones del sistema. También puedes usar una carpeta Aplicaciones dentro de tu carpeta de inicio. La etiqueta RC de la captura identifica nuestra build de prueba.",
        alt: "La ventana de la imagen de disco del Mac con Offdesk RC y un alias de la carpeta Aplicaciones.",
        caption: "Arrastra la app a Aplicaciones y abre la copia instalada.",
      },
      choose: {
        title: "2. Convierte este Mac en el hub",
        body: "En <strong>Which machine is this?</strong>, elige <strong>The one that stays on → Set this machine up</strong>. Elige esta opción si quieres que tu teléfono llegue a las terminales que se ejecutan en este Mac.",
        extra:
          "Elige <strong>Just connecting</strong> solo si ya tienes un Hub en otro lugar y quieres usar este Mac como cliente. No necesitas crear una cuenta para esta configuración local.",
      },
      ready: {
        title: "3. Deja que el Mac termine de prepararse",
        body: "La configuración actualizada comprueba cuatro cosas antes de mostrar la pantalla de conexión del teléfono. Que aparezca una dirección en pantalla no demuestra por sí solo que la configuración haya terminado.",
        checks: [
          "El Hub está en marcha y responde.",
          "Este Mac está registrado en el Hub.",
          "El Node local está en línea.",
          "La herramienta de terminal, tmux, está disponible.",
        ],
        extra:
          "Cuando esté listo, verás <strong>Connect your phone</strong>. Elige <strong>Pair an encrypted device</strong> para generar el código de emparejamiento. Si falla una comprobación, usa la acción de reintentar de la pantalla de configuración. Si macOS pregunta si Offdesk puede aceptar conexiones entrantes, permítelo en el Mac al que quieres que llegue tu teléfono.",
      },
      terminal: {
        title: "4. Abre tu primera terminal",
        body: "Elige <strong>Open my terminal</strong>. Si ves <strong>No terminals yet</strong>, mira el control de arriba a la derecha: si dice <strong>Watching / Viewing</strong>, haz clic en él para tomar el control y luego elige <strong>Start terminal</strong>. Si otro dispositivo ya tiene el control, asegúrate de que de verdad quieres quitárselo.",
        extra:
          "Escribe esta línea y pulsa Enter. Deberías ver las palabras devueltas debajo. Los comandos se ejecutan en tu Mac, incluso cuando los escribes en tu teléfono.",
        alt: "Offdesk ejecutando echo hello from offdesk en la shell del Mac de la cuenta de prueba, con hello from offdesk devuelto debajo.",
        caption: "Una shell real, con entrada y salida que funcionan. El estado del control determina si puedes crear una terminal o escribir.",
      },
      phone: {
        title: "5. Escanea desde la app del teléfono",
        body: "En el Mac, elige <strong>Phone</strong> o <strong>Show me</strong> para abrir el panel de conexión. Selecciona <strong>Offdesk App · Recommended</strong> y luego <strong>Pair an encrypted device</strong>. En la pantalla de conexión de la App del teléfono, elige <strong>Scan QR Code</strong> y escanea el código de emparejamiento cifrado recién generado. Permite el acceso a la cámara cuando te lo pida.",
        extra:
          "<strong>Browser access</strong> ofrece un código de inicio de sesión que la cámara del sistema de tu teléfono puede abrir en un navegador. <strong>Offdesk App</strong> genera un código de emparejamiento cifrado para el escáner de la App. Elige un modo; no hace falta escanear los dos códigos. Si el código de emparejamiento caduca, genera uno nuevo en el Mac.",
        alt: "El panel de conexión del teléfono en el Mac, con una dirección local, enlaces a las apps del teléfono y Pair an encrypted device; el código y el enlace de inicio de sesión están ocultos.",
        caption: "La captura antigua oculta su código y su enlace de inicio de sesión. En 0.7.1, selecciona Offdesk App y genera tu propio código de emparejamiento.",
        after:
          "Tras emparejar, busca este Mac y su terminal. Si no hay ninguna terminal que seleccionar, crea una en el Mac siguiendo el paso anterior. Prueba un comando corto desde el teléfono y luego cierra y vuelve a abrir la App del teléfono para comprobar que se reconecta.",
      },
      return: {
        title: "6. Cierra la app. Vuelve a tu terminal.",
        body: "Al salir de la App de Mac, los servicios Hub y Node siguen funcionando en segundo plano. Al volver a abrir la App puedes regresar a la terminal. Salir de la App no es lo mismo que poner el Mac en reposo, apagarlo o cerrar la sesión de macOS.",
        extra:
          "Mantén el Mac encendido, con la sesión iniciada y conectado. Una dirección local funciona en esa red; configura el acceso remoto por separado cuando quieras usar Offdesk fuera de casa. Escanear un código no hace que una dirección local sea accesible desde internet.",
      },
      cloud: {
        title: "7. Opcional: conéctate fuera de casa con tu cuenta de Offdesk",
        body: "El acceso remoto a través de Offdesk (offdesk.so) es por ahora una beta solo por invitación. Inicia sesión y canjea tu invitación en <a href='https://offdesk.so'>offdesk.so</a>. En el Mac, elige <strong>Set up remote access</strong>, sigue los pasos de inicio de sesión y verifica la autorización del equipo. Cuando la dirección remota esté lista, empareja tu teléfono con el modo Offdesk App.",
        extra:
          "Para el recorrido completo de un usuario nuevo, instala las últimas apps estables de macOS y Android desde este sitio. iOS se distribuye por TestFlight; las builds disponibles dependen de tu grupo de pruebas. Tras la configuración, desactiva la conexión Wi-Fi del teléfono y comprueba la terminal con datos móviles mientras el Mac sigue en línea. Un teléfono emparejado abre <strong>Hub &amp; connection</strong> desde su título. Si solo usas la red local, puedes prescindir de la cuenta de Offdesk y de las invitaciones.",
      },
    },
    trouble: "Si tu pantalla se ve distinta",
    faqs: [
      [
        "Connect a machine / Generate a token",
        "El Hub aún no tiene ninguna máquina utilizable; tu teléfono no necesita convertirse en host. Revisa primero la configuración en el Mac. Para el problema antiguo de 0.6.3, una recuperación manual es elegir Generate a token en este Mac y ejecutar el comando generado completo en la Terminal del sistema de ese mismo Mac. Es una vía de recuperación para la versión antigua, no un paso obligatorio de la instalación normal.",
      ],
      [
        "Al escanear se abre una página de inicio de sesión, o la dirección IP sola no inicia sesión",
        "Una dirección por sí sola no contiene credenciales de inicio de sesión. Usa el enlace de inicio de sesión completo o su código QR normal para iniciar sesión en el navegador. Usa el escáner de la App con el código de emparejamiento cifrado para el emparejamiento cifrado. No pongas enlaces de inicio de sesión completos ni códigos QR en chats compartidos.",
      ],
      [
        "El teléfono no se conecta o la pantalla está en blanco",
        "Comprueba que ambos dispositivos estén en la misma red local y que la dirección seleccionada sea accesible desde el teléfono. Las redes Wi-Fi de invitados pueden aislar los dispositivos. Confirma que la terminal funciona en el Mac y revisa el permiso de red local del teléfono. Si la pantalla sigue en negro tras escanear, cierra y vuelve a abrir la App, y luego informa de la versión de la App, el modelo de teléfono y los pasos. No debería hacer falta volver a abrirla cada vez.",
      ],
    ] as [string, string][],
    tested: "¿Qué probamos exactamente?",
    testedIntro:
      "El 7 de septiembre de 2026 hicimos la prueba en un Mac Mini con una cuenta estándar nueva, offdesk-test, sin configuración ni servicios de Offdesk y sin haber ejecutado antes ningún script de instalación. Era una cuenta de usuario limpia, no un Mac restaurado de fábrica. El 10 de septiembre hicimos una copia de seguridad y restablecimos la configuración de App/Hub en esa cuenta de prueba, y verificamos en 0.7.1-rc.1 la configuración automática, la generación del código cifrado, la entrada en la terminal y la reapertura. Esa segunda prueba conservó las herramientas del sistema, el estado del navegador y las sesiones antiguas de tmux.",
    passed: [
      "Descarga del DMG, arrastre a la carpeta Aplicaciones del usuario y apertura desde Finder.",
      "Instalación automática de Hub / Node, registro de la máquina, comprobaciones de conexión en vivo y de tmux, seguidas de un código QR ya generado.",
      "Entrada y salida en una terminal real.",
      "Persistencia de la terminal tras salir y volver a abrir la App, y reconexión tras reiniciar solo el Hub de prueba.",
    ],
    pending:
      "Aún sin completar en esta prueba: escaneo con un teléfono físico y reapertura en frío, cierre e inicio de sesión del usuario de prueba, y aceptación por Gatekeeper del paquete de producción firmado y notarizado. El usuario autorizó el primer arranque de la RC; eso no demuestra que la distribución de producción sea aceptada.",
    known:
      "También reprodujimos un fallo en la configuración inicial: Watching oculta la acción Start terminal. El paso 4 incluye la acción de tomar el control para que tengas claro el siguiente paso.",
    next: "Sigue adelante",
    nextText: "Primero familiarízate con la red local y luego lee sobre las conexiones cifradas y el acceso remoto.",
    encryption: "Conexiones cifradas",
    lan: "Solución de problemas en red local",
    allDocs: "Toda la documentación técnica",
  },
};

export default es;
