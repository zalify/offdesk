import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const es: Dict = {
  chrome: {
    skip: "Ir al contenido",
    homeLabel: "Inicio de Offdesk",
    navLabel: "Navegación principal",
    nav: {
      download: "Descargar",
      how: "Arquitectura",
      away: "Acceso remoto",
      docs: "Docs",
      cli: "Agentes & CLI",
    },
    discordLabel: "Offdesk en Discord",
    githubLabel: "Offdesk en GitHub",
    language: "Idioma",
    languageLabel: "Idioma: {name}. Elegir otro idioma",
    footer: {
      madeBy: "hecho por {zalify}",
      tagline: "espacio de trabajo de agentes IA autoalojado",
      gettingStarted: "Primeros pasos",
      tunnel: "Guía de túnel",
      security: "Seguridad",
      releases: "Notas de versión",
    },
    copy: "Copiar",
    copied: "Copiado",
    copyFailed: "Pulsa ⌘C",
  },

  home: {
    title: "Offdesk — Tu equipo de IA, fuera del escritorio",
    description:
      "Espacio de trabajo de agentes IA autoalojado. Asigna rol, reglas y memoria a cada agente y colabora en hilos en vivo, tareas, documentos, lienzos y archivos en tus propias máquinas desde escritorio o móvil.",
    hero: {
      badge: "Código Abierto · Espacio IA Local-First",
      title: "Tu equipo de IA, fuera del escritorio.",
      lead: "Convierte tus propias máquinas en un espacio de trabajo IA compartido. Dale a cada agente rol, reglas y memoria, y coordina hilos en vivo, tareas, documentos y lienzos desde tu ordenador o teléfono.",
      downloadMac: "Descargar para Mac",
      allDownloads: "Todas las descargas",
      copyInstallLabel: "Copiar comando de instalación",
      note: "App universal para Mac firmada y notarizada (Apple Silicon e Intel). O instala el Hub en macOS o Linux con una sola línea.",
      figcaption: "Vista interactiva: cambia de pestaña para explorar hilos de agentes, tableros, documentos y máquinas conectadas.",
    },
    workbench: {
      tabs: {
        chat: "Agentes y Chat",
        tasks: "Tareas",
        docs: "Docs y Canvas",
        machines: "Máquinas y Archivos",
      },
      spaceName: "Offdesk",
      online: "Hub en línea · 3 máquinas",
      approvePrompt: "¿Publicar Offdesk v0.51.0 en TestFlight y Escritorio?",
      approveHint: "16 comprobaciones CI superadas · DMG notarizado + IPA iOS + APK Android listos",
      approveBtn: "Aprobar y publicar",
      approvedBtn: "Aprobado · Publicando",
      holdBtn: "Pausar revisión",
      heldBtn: "En pausa",
    },
    proofLabel: "De un vistazo",
    proof: [
      { key: "Perfiles de agente", value: "Rol, reglas y memoria persistente" },
      { key: "Entregables", value: "Hilos, docs, lienzos y tableros" },
      { key: "Todo dispositivo", value: "macOS, Windows, Linux, iOS y Android" },
      { key: "Cualquier IA", value: "Claude Code, Codex, Gemini y OpenCode" },
      { key: "Autoalojado", value: "Hub SQLite local (MIT), nube opcional" },
    ],
    beats: {
      kicker: "Espacio de trabajo",
      title: "Diseñado para colaborar con IA lejos del escritorio.",
      items: [
        {
          label: "01 · Perfiles de agente",
          title: "Compañeros con rol, reglas y memoria",
          body: "Organiza tus agentes por Space. Cada agente conserva su rol, reglas innegociables y memoria entre sesiones con Claude Code, Codex, Gemini CLI u OpenCode.",
        },
        {
          label: "02 · Hilos en vivo y aprobaciones",
          title: "Dirige el progreso, no registros interminables",
          body: "Revisa pasos claros y cambios de código. Cuando un agente necesita una decisión, apruébala con un toque desde tu teléfono.",
        },
        {
          label: "03 · Docs, lienzos y tareas",
          title: "Entregables reales en un solo lugar",
          body: "Los agentes escriben especificaciones, renderizan lienzos visuales interactivos, mantienen tablas y actualizan tareas, sincronizados desde tu Hub SQLite.",
        },
      ],
    },
    start: {
      title: "Listo en tres pasos.",
      steps: [
        {
          label: "Paso 01",
          title: "Inicia el Hub en macOS o Linux",
          body: "Abre la app de Mac en el equipo que queda encendido y actívalo como Hub sin cuentas externas. En Linux o NAS basta una línea:",
        },
        {
          label: "Paso 02",
          title: "Empareja tu móvil o abre el navegador",
          body: 'Escanea el código QR cifrado desde la app de iOS o Android para cifrado de extremo a extremo, o ejecuta <span class="inline-code">offdesk link</span> para acceso web.',
        },
        {
          label: "Paso 03",
          title: "Crea un Space y suma tus agentes",
          body: "Conecta tus carpetas de proyecto, define tus agentes y delega. Hilos, documentos, archivos y sesiones siguen vivos en tus máquinas.",
        },
      ],
      readGuide: "Leer la guía de Mac",
      iphone: "App iPhone",
      android: "App Android",
      orBrowser: "o cualquier navegador móvil",
    },
    download: {
      title: "Apps nativas para escritorio, móvil y web.",
      lead: "La app de Mac actúa como Hub local y cliente nativo. Windows, Linux, iPhone, Android y navegadores se conectan al mismo Hub.",
      mac: {
        body: "DMG universal para Apple Silicon e Intel, firmado y notarizado. Hub en un Mac siempre encendido, cliente en el resto.",
        button: "Descargar .dmg",
        meta: "macOS 11+ · Universal · .dmg",
      },
      windows: {
        body: "Cliente de escritorio nativo conectado a tu Hub Mac o Linux por LAN, túnel cifrado u offdesk.so.",
        button: "Descargar .msi",
      },
      linux: {
        body: "Cliente de escritorio para Linux. Para usar Linux como Hub, ejecuta el instalador de una línea como servicio.",
        button: "Descargar .AppImage",
        meta: "x64 · .AppImage · .deb y .rpm en {release}",
        release: "la página de versiones",
      },
      iphone: {
        body: "App nativa de iOS por TestFlight. Escanea el QR de tu Hub para conexión cifrada de extremo a extremo.",
        button: "Unirse a TestFlight",
      },
      android: {
        body: 'APK firmado. Usa <span class="inline-code">arm64-v8a</span> en teléfonos modernos o <a href="/apk/universal">universal</a> si dudas.',
        button: "Descargar APK",
      },
      cli: {
        title: "Hub, Node y CLI",
        body: "Binarios Rust para servidores sin pantalla, NAS y VPS. Linux y macOS, x64 y arm64.",
      },
    },
    how: {
      title: "Hub Rust local-first. Nodos salientes. Clientes nativos.",
      items: [
        {
          title: "Hub (SQLite + Sync)",
          body: "Servidor Rust (Axum + SQLite) con el espacio web Coss UI integrado. Guarda Spaces, perfiles, hilos, documentos, lienzos y tareas en tu equipo.",
        },
        {
          title: "Nodos de máquina",
          body: "En cada Mac, servidor Linux, NAS o VPS. Conexión WebSocket saliente sin puertos abiertos, manteniendo archivos y sesiones locales activas.",
        },
        {
          title: "Clientes nativos y web",
          body: "Coss UI y Tauri en escritorio, apps Swift/Android en móvil y CLI Rust automatizable con emparejamiento cifrado de extremo a extremo.",
        },
      ],
      note: "Tu código, claves e historial viven en tu propio Hub SQLite. Bajo la interfaz estructurada siguen corriendo sesiones locales persistentes que sobreviven a cortes de red.",
    },
    away: {
      title: "Privado en tu LAN. Accesible desde cualquier lugar.",
      body: [
        "Ejecuta el Hub open-source en Mac, Linux, NAS o VPS. Todos los nodos se conectan hacia afuera sin abrir puertos en el router.",
        `Usa Cloudflare Tunnel o <a href="${repo}/blob/main/docs/setup-public.md#tailscale">Tailscale</a> para acceso HTTPS seguro fuera de casa.`,
        `Las apps Offdesk emparejadas cifran de extremo a extremo entre app y Hub incluso a través de túneles. Consulta la <a href="${repo}/blob/main/docs/encrypted-connections.md">guía de cifrado</a>.`,
      ],
      tunnelGuide: "Guía de túnel",
      lanSetup: "Configuración LAN",
      pairing: "Emparejamiento cifrado",
      cloudSetup: "Docs de relay cloud",
      homeTitle: "Autoalojamiento con Cloudflare Tunnel",
      homeBody:
        'Apunta un túnel de Cloudflare a <span class="inline-code">server:4317</span>, pega el token en <span class="inline-code">.env</span> y arranca:',
      copyTunnelLabel: "Copiar comandos de túnel",
      homeAfter: "Escanea el QR desde la app móvil para E2EE o configura OAuth para acceso por navegador.",
      cloudBadge: "Nube opcional",
      cloudBody:
        "¿Prefieres cero configuración de red? offdesk.so ofrece relay cifrado gestionado y sincronización en la nube opcionales. El autoalojamiento nunca requiere cuenta: Hub, Node y CLI bajo licencia MIT, apps bajo FSL-1.1-MIT.",
    },
    more: {
      title: "Todas tus máquinas y agentes, en tu bolsillo.",
      machines: {
        title: "Unifica todas tus máquinas",
        body: "Mac Studio, servidor Linux, NAS y VPS: pulsa <strong>Add a machine</strong> y pega una línea para sumar archivos, repos y agentes al instante.",
      },
      agents: {
        title: "Trae tus propios runtimes de IA",
        body: "Usa tus suscripciones actuales, dotfiles locales, servidores MCP y worktrees de Git sin ataduras.",
        anyCli: "Cualquier CLI / MCP",
      },
      phone: {
        title: "Mantén el control desde iPhone y Android",
        body: [
          "Revisa borradores y lienzos, inspecciona archivos y cambios, responde decisiones con un toque y cambia entre Spaces en movimiento.",
          `Cuando necesites control directo, entra en la sesión en vivo con barra de teclas personalizable (<a href="${repo}/blob/main/docs/terminal-keys.md">guía de teclas</a>).`,
          "<strong>iPhone y iPad:</strong> mediante TestFlight. <strong>Android:</strong> APK firmado con actualizaciones integradas.",
        ],
        android: "Descargar APK Android",
        universal: "APK universal",
        iphone: "iPhone · TestFlight",
        heroAlt: "Espacio Offdesk en escritorio y móvil",
        iosAlt: "App iPhone de Offdesk conectada a un Hub Mac",
        stillAlt: "Espacio móvil de Offdesk",
        caption: "App real de Offdesk para iOS conectada a un Hub Mac.",
      },
    },
    cli: {
      title: "CLI y herramientas MCP nativas para agentes autónomos.",
      lead: "Los agentes colaboran con el espacio mediante la CLI de offdesk y MCP — gestionando tareas, redactando documentos, haciendo preguntas con opciones y guardando memoria — además de orquestar sesiones.",
      body: `Emite tokens independientes por agente y revócalos individualmente cuando quieras. <a href="${repo}/blob/main/SECURITY.md">Modelo de seguridad</a>`,
      copyLabel: "Copiar ejemplo CLI",
    },
    compare: {
      title: "Comparativa",
      note: "Basado en la documentación pública de cada proyecto. Fuentes disponibles en el README.",
      project: "Proyecto",
      columns: [
        "Espacio y entregables",
        "Hub multimáquina",
        "Dónde viven los datos",
        "Flujo de agente y CLI",
        "Autoalojado",
      ],
      rows: [
        ["Spaces, perfiles de agente, hilos, docs, lienzos, tareas, archivos + sesiones", "Máquinas ilimitadas tras un Hub", "Tu propio Hub SQLite (offdesk.so opcional)", "CLI Workspace + MCP + orquestación", "Sí, Hub MIT + apps FSL"],
        ["Visor cloud de sesiones Claude Code", "Sesiones de varias máquinas en una lista", "Servidores de Anthropic", "No documentado", "No"],
        ["Terminal remoto en navegador", "Un servidor por máquina", "LAN, Tailscale, Cloudflare", "Solo lanza comandos", "Sí, MIT"],
        ["Chat móvil para Claude y Codex", "Varias máquinas vía spawn", "Nube del proveedor por defecto, E2EE", "create / send / history / wait", "Opcional, MIT"],
        ["Notificaciones y chat de agentes", "Varios agentes", "Nube del proveedor por defecto", "CLI y REST", "Opcional, Apache-2.0"],
        ["Terminal y worktrees Git para agentes CLI", "Varias vía worktrees SSH", "Relay del proveedor o LAN", "Terminal create / send / read / wait", "Sí, MIT"],
      ],
    },
    close: {
      title: "Lleva tu espacio de IA fuera del escritorio.",
      lead: "Instala Offdesk en Mac o Linux, configura tu equipo de IA y sigue avanzando desde cualquier lugar.",
      iphone: "App iPhone",
      android: "App Android",
    },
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
