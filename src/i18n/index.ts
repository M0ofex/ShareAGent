import { createSignal } from "solid-js";

export type Locale = "en" | "ar";

const STORAGE_KEY = "shareagent.locale";

const en = {
  // App & Document Title
  "app.title": "ShareAGent",
  "app.titleApproval": "Approval Needed — ShareAGent",
  "app.titleWorking": "Working... — ShareAGent",
  "app.skipToComposer": "Skip to chat composer",
  "app.updateReady": "Update {version} is ready.",
  "app.installing": "Installing...",
  "app.updateAndRestart": "Update & Restart",
  "app.viewChanges": "What's new",
  "app.dismissUpdateBanner": "Dismiss update banner",
  "app.dismissErrorAlert": "Dismiss error alert",
  "app.installUpdateFailed": "Failed to install update",

  // Roles & Common
  "role.host": "Host",
  "role.guest": "Guest",
  "role.agent": "Agent",
  "role.system": "System",
  "role.quickRun": "Quick Run",
  "common.copy": "Copy",
  "common.copied": "Copied",
  "common.cancel": "Cancel",
  "common.edit": "Edit",
  "common.refresh": "Refresh",
  "common.clear": "Clear",
  "common.reload": "Reload",
  "common.close": "Close",
  "common.hostLocal": "Host Local",
  "common.roomCode": "Room Code",
  "common.roomLabel": "Room {endpoint}",

  // TopBar
  "topbar.noWorkspace": "No workspace selected",
  "topbar.setWorkspace": "Set workspace path...",
  "topbar.workspaceInputLabel": "Host workspace directory path",
  "topbar.applyWorkspace": "Apply workspace path",
  "topbar.cancelWorkspace": "Cancel workspace edit",
  "topbar.set": "Set",
  "topbar.clean": "clean",
  "topbar.dirty": "{count} dirty",
  "topbar.secretUntracked": "Secret Untracked",
  "topbar.modeGroup": "Agent execution mode",
  "topbar.plan": "Plan",
  "topbar.planSub": "Read-only",
  "topbar.build": "Build",
  "topbar.buildSub": "Tools",
  "topbar.addApiKey": "Add API Key Slot",
  "topbar.tokReq": "{tokens} tok · {requests} req",
  "topbar.resyncTitle": "Resync latest state from Host",
  "topbar.sync": "Sync",
  "topbar.undo": "Undo",
  "topbar.sidePanelsGroup": "Workspace side panels",
  "topbar.explorer": "Explorer",
  "topbar.diffs": "Diffs",
  "topbar.preview": "Preview",
  "topbar.openSettings": "Open settings and diagnostic logs",
  "topbar.settingsTitle": "Settings & Logs",
  "topbar.switchLanguage": "Switch language",

  // TabBar
  "tabbar.navLabel": "Project session tabs",
  "tabbar.generating": "Generating response",
  "tabbar.closeTab": "Close tab {title}",
  "tabbar.newTabLabel": "New project tab",
  "tabbar.newTab": "New Tab",

  // ChatTimeline
  "timeline.emptyTitle": "Collaborative AI Coding Room",
  "timeline.emptyDesc":
    "Host and Guest share one live agent conversation, pool API keys with automatic 429 failover, and inspect every diff together.",
  "timeline.planBadge": "Plan Mode (Read-Only)",
  "timeline.buildBadge": "Build Mode (Tools Active)",
  "timeline.step1Title": "1. Configure Provider Key Pool",
  "timeline.step1Ready": "{count} slot(s) ready in session memory.",
  "timeline.step1Empty":
    "Add Host or Guest OpenRouter / OpenAI-compatible API keys.",
  "timeline.step2Title": "2. Host or Join a Shared Room",
  "timeline.step2Desc":
    "Share a 1-click Room Code (SA-XXXXXX) or Direct WebSocket LAN URL.",
  "timeline.quickStart": "Quick start:",
  "timeline.quickPromptText":
    "Inspect the project structure and summarize the architecture before making changes.",
  "timeline.quickSummarize": "Summarize project structure",
  "timeline.streaming": "streaming",
  "timeline.attachedScreenshot": "Attached screenshot {index} from {author}",
  "timeline.jumpToLatest": "Jump to latest",
  "timeline.jumpToTop": "Jump to top",
  "timeline.pausedFallback":
    "Last turn paused or encountered an error. You can retry the step safely.",
  "timeline.retryLastStep": "Retry Last Step",
  "timeline.turnQueue": "Turn Queue ({count}):",
  "timeline.imageCount": "[{count} image(s)]",
  "timeline.searchPlaceholder": "Search messages, tools, terminal...",
  "timeline.prevMatch": "Previous match",
  "timeline.nextMatch": "Next match",
  "timeline.closeSearch": "Close search",
  "timeline.earlierToolCalls": "{count} earlier tool calls",
  "timeline.closeImagePreview": "Close image preview",
  "timeline.attachmentPreview": "Attachment preview",
  "timeline.collapseResponse": "Collapse response",
  "timeline.expandResponse": "Expand response",
  "timeline.turnsNav": "Conversation turns",

  // ChatComposer
  "composer.slashLabel": "Slash commands",
  "composer.slashTitle": "Slash Commands",
  "composer.slashHint": "Up/Down to select · Tab or Enter to complete",
  "composer.formLabel": "Send prompt or slash command",
  "composer.attachedImage": "Attached image {index}",
  "composer.imageChip": "Image #{index}",
  "composer.removeImage": "Remove attached image {index}",
  "composer.imagesCount": "{count}/{max} images",
  "composer.inputLabel": "Message or slash command as {author}",
  "composer.placeholderPlan":
    "Ask in Plan mode as {author} (paste screenshot or type / for commands)...",
  "composer.placeholderBuild":
    "Prompt in Build mode as {author} (paste screenshot or type / for commands)...",
  "composer.attachAria": "Attach screenshot or image",
  "composer.attachImage": "Attach Image",
  "composer.hints": "Enter to send · Shift+Enter newline · Paste screenshot ·",
  "composer.commandsWord": "commands",
  "composer.charsEstimate": "~{count}k chars",
  "composer.stopAbort": "Stop / Abort",
  "composer.send": "Send",
  "composer.queuePrompt": "Queue Prompt",

  // Slash commands
  "slash.plan": "Switch to read-only Plan mode (inspect and propose only)",
  "slash.build": "Switch to Build mode (enable file edits and terminal tools)",
  "slash.compact": "Compact older conversation turns into a concise summary",
  "slash.switch": "Switch active provider key slot (or cycle to next available)",
  "slash.undo": "Roll back workspace files to the last checkpoint",
  "slash.retry": "Retry the last failed or paused agent turn",
  "slash.stop": "Immediately stop active generation",
  "slash.clear": "Clear active error banner and local preview selection",

  // MessageContent
  "message.thinking": "Thinking...",
  "message.reasoning": "Reasoning",

  // InlineCards
  "cards.sourceAgent": "Agent Prompt",
  "cards.sourceVerify": "Auto-Verify Fix",
  "cards.sourceManual": "External Manual Edit",
  "cards.sensitiveFile": "Sensitive File",
  "cards.arguments": "Arguments",
  "cards.waitingOutput": "Waiting for tool output...",
  "cards.output": "Output",
  "cards.noDiffLines": "No unified diff lines recorded.",
  "cards.destructiveGit": "Destructive Git",
  "cards.exitCode": "exit {code}",
  "cards.streamingOutput": "Streaming command output...",
  "cards.noOutput": "(no output)",
  "cards.guardGit": "Destructive Git Guard",
  "cards.guardSensitive": "Sensitive File Guard",
  "cards.guardTerminal": "Terminal Execution Guard",
  "cards.requestedBy": "Requested by {role}",
  "cards.approvedByHost": "Approved by Host",
  "cards.rejectedByHost": "Rejected by Host",
  "cards.waitingApproval": "Waiting for Host approval...",
  "cards.hostReviewRequired":
    "Host review required before workspace execution.",
  "cards.reject": "Reject",
  "cards.approve": "Approve",

  // SidePanel
  "side.asideLabel": "Workspace inspection panel",
  "side.tabsLabel": "Workspace inspection tabs",
  "side.close": "Close side panel",
  "side.readOnlyFiles": "Read-Only Workspace Files",
  "side.filterFiles": "Filter files",
  "side.filterPlaceholder": "Filter files... (Ctrl+P)",
  "side.sensitiveWarningTitle": "Sensitive file warning",
  "side.sensitiveWarningBody":
    "may contain API secrets or environment credentials. Open read-only view?",
  "side.confirmReadOnly": "Confirm Read-Only",
  "side.noFilesLoaded":
    "No workspace files loaded yet. Set a workspace path or click Refresh.",
  "side.noFilesMatching": 'No files matching "{query}".',
  "side.filteredFilesLabel": "Filtered workspace files",
  "side.workspaceFilesLabel": "Workspace files",
  "side.sensitiveBadge": "sensitive",
  "side.readOnlyBadge": "Read-Only",
  "side.closeFileViewer": "Close file viewer",
  "side.checkpointsTitle": "Checkpoints ({count})",
  "side.hostCanRollback": "Host can roll back checkpoints",
  "side.rollbackLatest": "Rollback / Undo Latest",
  "side.checkpointsEmpty":
    "Checkpoints are created automatically before agent file modifications.",
  "side.liveDiffFeed": "Live Diff Feed ({count})",
  "side.filterDiffsLabel": "Filter diffs by attribution",
  "side.filterAll": "All",
  "side.filterAgent": "Agent Prompt",
  "side.filterVerify": "Auto-Verify",
  "side.filterManual": "Manual Edit",
  "side.noDiffsFilter": "No diffs recorded for this filter yet.",
  "side.quickRunScripts": "Quick Run Scripts",
  "side.streamsToChat": "Streams output to shared chat",
  "side.hostScripts": "Host workspace scripts",
  "side.forwardedPreview": "Forwarded Host Preview",
  "side.hostPort": "Host port {port}",
  "side.hostPortActive": "active",
  "side.hostPreviewIdle": "Host preview idle",
  "side.autoVerifyPrefix": "Auto-Verify: {cmd}",
  "side.previewRouteLabel": "Preview route path",
  "side.loadPreview": "Load Preview",
  "side.sharedPreviewTitle": "Shared Local Preview & Auto-Verify",
  "side.localPortLabel": "Local Port (blank = auto)",
  "side.autoVerifyLabel": "Auto-Verify Command (optional)",
  "side.notConfigured": "Not configured yet",
  "side.applyPreview": "Apply Preview",
  "side.guestPreviewEmpty":
    "Click Load Preview to tunnel the Host's running local web server over the room transport.",
  "side.hostPreviewEmpty":
    "Enter a local dev server port (or leave blank to auto-select) and click Apply Preview to share a live preview with Guests.",
  "side.forwardedIframeTitle": "Forwarded host application preview",
  "side.sharedIframeTitle": "Shared live application preview",

  // RoomModal
  "room.title": "Shared Coding Room Connection",
  "room.subtitle":
    "Host via 1-click Room Code or LAN WebSocket, or join a peer's session.",
  "room.close": "Close room connection dialog",
  "room.hostingP2p": "Hosting Room Code (WebRTC P2P)",
  "room.hostingWs": "Hosting Direct WebSocket (LAN/VPN)",
  "room.guestP2p": "Connected as Guest (Room Code)",
  "room.guestWs": "Connected as Guest (WebSocket)",
  "room.leaveRoom": "Leave Room",
  "room.stopSharing": "Stop Sharing",
  "room.connectedPeers": "Connected peers:",
  "room.tabListLabel": "Room connection mode",
  "room.tabHost": "Host a Room",
  "room.tabJoin": "Join as Guest",
  "room.modeBTitle": "Mode B · 1-Click Shareable Room Code (Internet P2P)",
  "room.zeroPortForward": "Zero Port-Forwarding",
  "room.modeBDesc":
    "Generates a short SA-XXXXXX code over WebRTC DataChannels so a remote teammate can join immediately.",
  "room.generateCode": "Generate Shareable Room Code",
  "room.modeATitle": "Mode A · Direct WebSocket Server (LAN / Tailscale / VPN)",
  "room.modeADesc":
    "Binds a local Rust WebSocket server on your machine for zero-external-dependency LAN or mesh VPN sessions.",
  "room.listenPort": "Listen Port",
  "room.startWsHost": "Start Direct WS Host",
  "room.displayNameLabel": "Your Display Name in Chat",
  "room.displayNamePlaceholder": "Alex (Guest)",
  "room.joinCodeTitle": "Mode B · Join with Room Code",
  "room.shareableCodeLabel": "Shareable Room Code",
  "room.joinRoomCode": "Join Room Code",
  "room.joinWsTitle": "Mode A · Join via Direct WebSocket URL",
  "room.hostWsLabel": "Host WebSocket Address",
  "room.joinWs": "Join WebSocket",
  "room.clipboardUnavailable":
    "Clipboard copy unavailable — select and copy manually.",
  "room.invalidPort": "Enter a valid TCP port between 1024 and 65535.",

  // ProviderDrawer
  "provider.title": "Provider Key Pool & Failover",
  "provider.subtitle":
    "Pool Host and Guest keys with automatic HTTP 429 continuation.",
  "provider.close": "Close provider key pool drawer",
  "provider.privacyStrong": "Session-scoped key privacy:",
  "provider.privacyBody":
    "Raw API keys live only in memory for this session by default and are cleared when ShareAGent closes. Peers and disk snapshots only ever see masked identifiers",
  "provider.configuredSlots": "Configured Slots ({count})",
  "provider.newSlotInstead": "New slot instead",
  "provider.emptySlots":
    "No API key slots added yet. Add an OpenRouter or OpenAI-compatible slot below to begin.",
  "provider.statusActive": "Active",
  "provider.statusStandby": "Standby",
  "provider.statusRateLimited": "Rate Limited",
  "provider.statusError": "Error",
  "provider.statusDisabled": "Disabled",
  "provider.masked": "masked",
  "provider.noKey": "no key",
  "provider.reqTok": "{requests} req · {tokens} tok",
  "provider.useSlot": "Use Slot",
  "provider.test": "Test",
  "provider.editSlotAria": "Edit {label}",
  "provider.removeSlotAria": "Remove {label}",
  "provider.editSlotTitle": "Edit Provider Key Slot",
  "provider.addSlotTitle": "Contribute {role} Key Slot",
  "provider.endpointType": "Provider Endpoint Type",
  "provider.openRouter": "OpenRouter",
  "provider.openAiCompatible": "OpenAI-Compatible",
  "provider.slotLabel": "Slot Label",
  "provider.slotPlaceholderHost": "Host OpenRouter Primary",
  "provider.slotPlaceholderGuest": "Guest OpenRouter Backup",
  "provider.baseUrl": "Base URL",
  "provider.modelId": "Model ID",
  "provider.fetchModels": "Fetch Models",
  "provider.fetching": "Fetching...",
  "provider.availableModels": "Available ({filtered}/{total})",
  "provider.freeOnly": "Free only",
  "provider.freeBadge": "FREE",
  "provider.apiKey": "API Key",
  "provider.hideKeyAria": "Hide API key",
  "provider.showKeyAria": "Show API key",
  "provider.hide": "Hide",
  "provider.show": "Show",
  "provider.apiKeyEditPlaceholder":
    "Leave blank to keep existing in-memory key",
  "provider.sessionOnlyLabel":
    "Keep raw API key in session memory only (recommended — cleared on app close; never written in plain text to disk).",
  "provider.cancelEdit": "Cancel Edit",
  "provider.updateSlot": "Update Slot",
  "provider.addSlotBtn": "Add Key Slot to Pool",

  // SettingsModal
  "settings.title": "App Settings & Diagnostics",
  "settings.close": "Close settings",
  "settings.languageTitle": "Interface Language",
  "settings.languageDesc":
    "Choose the display language and text direction (RTL / LTR).",
  "settings.langEn": "English",
  "settings.langAr": "العربية",
  "settings.versionTitle": "ShareAGent Version",
  "settings.versionDescPrefix": "Updates are pulled directly from",
  "settings.versionDescSuffix": "GitHub Releases.",
  "settings.checking": "Checking...",
  "settings.checkUpdates": "Check for Updates",
  "settings.updateTo": "Update to v{version}",
  "settings.releaseNotesTitle": "What's new in v{version}",
  "settings.noReleaseNotes": "No release notes provided.",
  "settings.desktopOnly": "Update checks run inside the desktop app.",
  "settings.newVersionAvailable": "New version v{version} is available!",
  "settings.latestVersion": "You are on the latest version (v{version}).",
  "settings.checkFailed": "Failed to check for updates.",
  "settings.installFailed": "Failed to install update.",
  "settings.logsTitle": "Application Logs ({count})",
  "settings.logFile": "Log file: {path}",
  "settings.logsEmpty": "No errors or diagnostic logs recorded yet.",
} as const;

export type TranslationKey = keyof typeof en;

const ar: Record<TranslationKey, string> = {
  // App & Document Title
  "app.title": "ShareAGent",
  "app.titleApproval": "مطلوب موافقة — ShareAGent",
  "app.titleWorking": "جارٍ العمل... — ShareAGent",
  "app.skipToComposer": "تخطي إلى مربع الكتابة",
  "app.updateReady": "التحديث {version} جاهز.",
  "app.installing": "جارٍ التثبيت...",
  "app.updateAndRestart": "تحديث وإعادة تشغيل",
  "app.viewChanges": "ما الجديد؟",
  "app.dismissUpdateBanner": "إغلاق شريط التحديث",
  "app.dismissErrorAlert": "إغلاق تنبيه الخطأ",
  "app.installUpdateFailed": "فشل تثبيت التحديث",

  // Roles & Common
  "role.host": "المضيف",
  "role.guest": "الضيف",
  "role.agent": "الوكيل",
  "role.system": "النظام",
  "role.quickRun": "تشغيل سريع",
  "common.copy": "نسخ",
  "common.copied": "تم النسخ",
  "common.cancel": "إلغاء",
  "common.edit": "تعديل",
  "common.refresh": "تحديث",
  "common.clear": "مسح",
  "common.reload": "إعادة تحميل",
  "common.close": "إغلاق",
  "common.hostLocal": "محلي (المضيف)",
  "common.roomCode": "رمز الغرفة",
  "common.roomLabel": "غرفة {endpoint}",

  // TopBar
  "topbar.noWorkspace": "لم يتم اختيار مجلد عمل",
  "topbar.setWorkspace": "تحديد مسار المشروع...",
  "topbar.workspaceInputLabel": "مسار مجلد مشروع المضيف",
  "topbar.applyWorkspace": "تطبيق مسار المشروع",
  "topbar.cancelWorkspace": "إلغاء تعديل المسار",
  "topbar.set": "تعيين",
  "topbar.clean": "نظيف",
  "topbar.dirty": "{count} معدّل",
  "topbar.secretUntracked": "ملف سري غير متتبع",
  "topbar.modeGroup": "وضع تشغيل الوكيل",
  "topbar.plan": "تخطيط",
  "topbar.planSub": "قراءة فقط",
  "topbar.build": "بناء",
  "topbar.buildSub": "أدوات",
  "topbar.addApiKey": "إضافة مفتاح API",
  "topbar.tokReq": "{tokens} رمز · {requests} طلب",
  "topbar.resyncTitle": "مزامنة أحدث حالة من المضيف",
  "topbar.sync": "مزامنة",
  "topbar.undo": "تراجع",
  "topbar.sidePanelsGroup": "لوحات مساحة العمل",
  "topbar.explorer": "الملفات",
  "topbar.diffs": "التغييرات",
  "topbar.preview": "المعاينة",
  "topbar.openSettings": "فتح الإعدادات وسجلات التشخيص",
  "topbar.settingsTitle": "الإعدادات والسجلات",
  "topbar.switchLanguage": "تبديل اللغة",

  // TabBar
  "tabbar.navLabel": "تابات جلسات المشروع",
  "tabbar.generating": "جارٍ توليد الرد",
  "tabbar.closeTab": "إغلاق تاب {title}",
  "tabbar.newTabLabel": "تاب مشروع جديد",
  "tabbar.newTab": "تاب جديد",

  // ChatTimeline
  "timeline.emptyTitle": "غرفة برمجة تعاونية بالذكاء الاصطناعي",
  "timeline.emptyDesc":
    "يتشارك المضيف والضيف محادثة وكيل واحدة مباشرة، مع تجميع مفاتيح API والتبديل التلقائي عند خطأ 429، ومراجعة كل تعديل معًا.",
  "timeline.planBadge": "وضع التخطيط (قراءة فقط)",
  "timeline.buildBadge": "وضع البناء (الأدوات مفعّلة)",
  "timeline.step1Title": "١. إعداد مجمّع مفاتيح المزوّد",
  "timeline.step1Ready": "{count} مفتاح جاهز في ذاكرة الجلسة.",
  "timeline.step1Empty":
    "أضف مفاتيح OpenRouter أو OpenAI-compatible للمضيف أو الضيف.",
  "timeline.step2Title": "٢. استضافة غرفة مشتركة أو الانضمام إليها",
  "timeline.step2Desc":
    "شارك رمز غرفة بضغطة واحدة (SA-XXXXXX) أو رابط WebSocket على الشبكة المحلية.",
  "timeline.quickStart": "بداية سريعة:",
  "timeline.quickPromptText":
    "افحص بنية المشروع ولخّص المعمارية قبل إجراء أي تعديلات.",
  "timeline.quickSummarize": "تلخيص بنية المشروع",
  "timeline.streaming": "يبث الآن",
  "timeline.attachedScreenshot": "لقطة شاشة مرفقة {index} من {author}",
  "timeline.jumpToLatest": "الانتقال للأحدث",
  "timeline.jumpToTop": "الانتقال للبداية",
  "timeline.pausedFallback":
    "توقفت الخطوة الأخيرة أو واجهت خطأً. يمكنك إعادة المحاولة بأمان.",
  "timeline.retryLastStep": "إعادة آخر خطوة",
  "timeline.turnQueue": "قائمة الانتظار ({count}):",
  "timeline.imageCount": "[{count} صورة]",
  "timeline.searchPlaceholder": "ابحث في الرسائل والأدوات والطرفية...",
  "timeline.prevMatch": "النتيجة السابقة",
  "timeline.nextMatch": "النتيجة التالية",
  "timeline.closeSearch": "إغلاق البحث",
  "timeline.earlierToolCalls": "{count} استدعاءات أدوات سابقة",
  "timeline.closeImagePreview": "إغلاق معاينة الصورة",
  "timeline.attachmentPreview": "معاينة المرفق",
  "timeline.collapseResponse": "طيّ الرد",
  "timeline.expandResponse": "توسيع الرد",
  "timeline.turnsNav": "رسائل المحادثة",

  // ChatComposer
  "composer.slashLabel": "أوامر الشرطة المائلة",
  "composer.slashTitle": "الأوامر السريعة",
  "composer.slashHint": "أعلى/أسفل للاختيار · Tab أو Enter للإكمال",
  "composer.formLabel": "إرسال رسالة أو أمر سريع",
  "composer.attachedImage": "صورة مرفقة {index}",
  "composer.imageChip": "صورة #{index}",
  "composer.removeImage": "إزالة الصورة المرفقة {index}",
  "composer.imagesCount": "{count}/{max} صور",
  "composer.inputLabel": "رسالة أو أمر سريع بصفتك {author}",
  "composer.placeholderPlan":
    "اسأل في وضع التخطيط بصفتك {author} (ألصق صورة أو اكتب / للأوامر)...",
  "composer.placeholderBuild":
    "اكتب طلبًا في وضع البناء بصفتك {author} (ألصق صورة أو اكتب / للأوامر)...",
  "composer.attachAria": "إرفاق لقطة شاشة أو صورة",
  "composer.attachImage": "إرفاق صورة",
  "composer.hints": "Enter للإرسال · Shift+Enter سطر جديد · لصق صورة ·",
  "composer.commandsWord": "أوامر",
  "composer.charsEstimate": "~{count} ألف حرف",
  "composer.stopAbort": "إيقاف فوري",
  "composer.send": "إرسال",
  "composer.queuePrompt": "إضافة للطابور",

  // Slash commands
  "slash.plan": "التبديل إلى وضع التخطيط (قراءة فقط وفحص واقتراحات)",
  "slash.build": "التبديل إلى وضع البناء (تفعيل تعديل الملفات والطرفية)",
  "slash.compact": "ضغط الرسائل القديمة في ملخص موجز",
  "slash.switch": "تبديل مفتاح المزوّد النشط (أو الانتقال للتالي المتاح)",
  "slash.undo": "إرجاع ملفات المشروع إلى آخر نقطة حفظ",
  "slash.retry": "إعادة محاولة آخر خطوة فاشلة أو متوقفة",
  "slash.stop": "إيقاف التوليد النشط فورًا",
  "slash.clear": "مسح تنبيه الخطأ وتحديد المعاينة المحلي",

  // MessageContent
  "message.thinking": "يفكر...",
  "message.reasoning": "سلسلة التفكير",

  // InlineCards
  "cards.sourceAgent": "طلب الوكيل",
  "cards.sourceVerify": "إصلاح التحقق التلقائي",
  "cards.sourceManual": "تعديل يدوي خارجي",
  "cards.sensitiveFile": "ملف حساس",
  "cards.arguments": "المعاملات",
  "cards.waitingOutput": "بانتظار مخرجات الأداة...",
  "cards.output": "المخرجات",
  "cards.noDiffLines": "لا توجد أسطر فروقات مسجلة.",
  "cards.destructiveGit": "أمر Git خطير",
  "cards.exitCode": "خروج {code}",
  "cards.streamingOutput": "جارٍ بث مخرجات الأمر...",
  "cards.noOutput": "(بدون مخرجات)",
  "cards.guardGit": "حماية Git التدميرية",
  "cards.guardSensitive": "حماية الملفات الحساسة",
  "cards.guardTerminal": "حماية تنفيذ الطرفية",
  "cards.requestedBy": "بواسطة {role}",
  "cards.approvedByHost": "تمت الموافقة من المضيف",
  "cards.rejectedByHost": "تم الرفض من المضيف",
  "cards.waitingApproval": "بانتظار موافقة المضيف...",
  "cards.hostReviewRequired": "مطلوب مراجعة المضيف قبل التنفيذ على المشروع.",
  "cards.reject": "رفض",
  "cards.approve": "موافقة",

  // SidePanel
  "side.asideLabel": "لوحة فحص مساحة العمل",
  "side.tabsLabel": "تابات فحص مساحة العمل",
  "side.close": "إغلاق اللوحة الجانبية",
  "side.readOnlyFiles": "ملفات المشروع (قراءة فقط)",
  "side.filterFiles": "تصفية الملفات",
  "side.filterPlaceholder": "ابحث في الملفات... (Ctrl+P)",
  "side.sensitiveWarningTitle": "تحذير ملف حساس",
  "side.sensitiveWarningBody":
    "قد يحتوي على مفاتيح API أو بيانات اعتماد. هل تريد فتحه للقراءة فقط؟",
  "side.confirmReadOnly": "تأكيد القراءة فقط",
  "side.noFilesLoaded":
    "لم يتم تحميل ملفات المشروع بعد. حدد مسار المشروع أو اضغط تحديث.",
  "side.noFilesMatching": 'لا توجد ملفات تطابق "{query}".',
  "side.filteredFilesLabel": "الملفات المطابقة للبحث",
  "side.workspaceFilesLabel": "ملفات مساحة العمل",
  "side.sensitiveBadge": "حساس",
  "side.readOnlyBadge": "قراءة فقط",
  "side.closeFileViewer": "إغلاق عارض الملف",
  "side.checkpointsTitle": "نقاط الحفظ ({count})",
  "side.hostCanRollback": "يمكن للمضيف التراجع عن نقاط الحفظ",
  "side.rollbackLatest": "تراجع عن آخر نقطة",
  "side.checkpointsEmpty":
    "يتم إنشاء نقاط الحفظ تلقائيًا قبل تعديلات الوكيل على الملفات.",
  "side.liveDiffFeed": "سجل التغييرات المباشر ({count})",
  "side.filterDiffsLabel": "تصفية التغييرات حسب المصدر",
  "side.filterAll": "الكل",
  "side.filterAgent": "الوكيل",
  "side.filterVerify": "التحقق التلقائي",
  "side.filterManual": "تعديل يدوي",
  "side.noDiffsFilter": "لا توجد تغييرات مسجلة لهذا المرشح بعد.",
  "side.quickRunScripts": "أوامر التشغيل السريع",
  "side.streamsToChat": "يبث المخرجات إلى المحادثة المشتركة",
  "side.hostScripts": "أوامر مشروع المضيف",
  "side.forwardedPreview": "معاينة المضيف المُمرّرة",
  "side.hostPort": "منفذ المضيف {port}",
  "side.hostPortActive": "نشط",
  "side.hostPreviewIdle": "معاينة المضيف متوقفة",
  "side.autoVerifyPrefix": "التحقق التلقائي: {cmd}",
  "side.previewRouteLabel": "مسار المعاينة",
  "side.loadPreview": "تحميل المعاينة",
  "side.sharedPreviewTitle": "المعاينة المحلية المشتركة والتحقق التلقائي",
  "side.localPortLabel": "المنفذ المحلي (فارغ = تلقائي)",
  "side.autoVerifyLabel": "أمر التحقق التلقائي (اختياري)",
  "side.notConfigured": "غير مضبوط بعد",
  "side.applyPreview": "تطبيق المعاينة",
  "side.guestPreviewEmpty":
    "اضغط تحميل المعاينة لتمرير خادم المضيف المحلي عبر اتصال الغرفة.",
  "side.hostPreviewEmpty":
    "أدخل رقم منفذ الخادم المحلي (أو اتركه فارغًا للاختيار التلقائي) واضغط تطبيق المعاينة لمشاركتها مع الضيوف.",
  "side.forwardedIframeTitle": "معاينة تطبيق المضيف المُمرّرة",
  "side.sharedIframeTitle": "معاينة التطبيق المباشرة المشتركة",

  // RoomModal
  "room.title": "اتصال غرفة البرمجة المشتركة",
  "room.subtitle":
    "استضف عبر رمز غرفة بضغطة واحدة أو WebSocket محلي، أو انضم لجلسة زميل.",
  "room.close": "إغلاق نافذة اتصال الغرفة",
  "room.hostingP2p": "استضافة برمز الغرفة (WebRTC P2P)",
  "room.hostingWs": "استضافة عبر WebSocket مباشر (LAN/VPN)",
  "room.guestP2p": "متصل كضيف (رمز الغرفة)",
  "room.guestWs": "متصل كضيف (WebSocket)",
  "room.leaveRoom": "مغادرة الغرفة",
  "room.stopSharing": "إيقاف المشاركة",
  "room.connectedPeers": "المتصلون:",
  "room.tabListLabel": "وضع اتصال الغرفة",
  "room.tabHost": "استضافة غرفة",
  "room.tabJoin": "انضمام كضيف",
  "room.modeBTitle": "الوضع B · رمز غرفة قابل للمشاركة بضغطة (إنترنت P2P)",
  "room.zeroPortForward": "بدون فتح منافذ",
  "room.modeBDesc":
    "ينشئ رمزًا قصيرًا SA-XXXXXX عبر قنوات WebRTC ليتمكن زميلك عن بُعد من الانضمام فورًا.",
  "room.generateCode": "إنشاء رمز غرفة للمشاركة",
  "room.modeATitle": "الوضع A · خادم WebSocket مباشر (LAN / Tailscale / VPN)",
  "room.modeADesc":
    "يشغّل خادم WebSocket محليًا على جهازك لجلسات الشبكة المحلية أو VPN بدون أي خوادم خارجية.",
  "room.listenPort": "منفذ الاستماع",
  "room.startWsHost": "بدء استضافة WS المباشر",
  "room.displayNameLabel": "اسمك الظاهر في المحادثة",
  "room.displayNamePlaceholder": "أحمد (ضيف)",
  "room.joinCodeTitle": "الوضع B · الانضمام برمز الغرفة",
  "room.shareableCodeLabel": "رمز الغرفة",
  "room.joinRoomCode": "انضمام برمز الغرفة",
  "room.joinWsTitle": "الوضع A · الانضمام عبر رابط WebSocket مباشر",
  "room.hostWsLabel": "عنوان WebSocket للمضيف",
  "room.joinWs": "انضمام عبر WebSocket",
  "room.clipboardUnavailable": "النسخ غير متاح — حدد النص وانسخه يدويًا.",
  "room.invalidPort": "أدخل رقم منفذ TCP صحيحًا بين 1024 و 65535.",

  // ProviderDrawer
  "provider.title": "مجمّع مفاتيح المزوّد والتبديل التلقائي",
  "provider.subtitle":
    "اجمع مفاتيح المضيف والضيف مع الاستمرار التلقائي عند خطأ HTTP 429.",
  "provider.close": "إغلاق درج مفاتيح المزوّد",
  "provider.privacyStrong": "خصوصية المفاتيح على مستوى الجلسة:",
  "provider.privacyBody":
    "تبقى مفاتيح API الخام في الذاكرة فقط لهذه الجلسة افتراضيًا وتُمسح عند إغلاق ShareAGent. لا يرى الأقران أو الملفات المحفوظة سوى معرّفات مقنّعة",
  "provider.configuredSlots": "المفاتيح المُعدّة ({count})",
  "provider.newSlotInstead": "مفتاح جديد بدلًا من التعديل",
  "provider.emptySlots":
    "لم تتم إضافة مفاتيح API بعد. أضف مفتاح OpenRouter أو OpenAI-compatible أدناه للبدء.",
  "provider.statusActive": "نشط",
  "provider.statusStandby": "احتياطي",
  "provider.statusRateLimited": "محدود المعدل",
  "provider.statusError": "خطأ",
  "provider.statusDisabled": "معطّل",
  "provider.masked": "مقنّع",
  "provider.noKey": "بدون مفتاح",
  "provider.reqTok": "{requests} طلب · {tokens} رمز",
  "provider.useSlot": "استخدام",
  "provider.test": "اختبار",
  "provider.editSlotAria": "تعديل {label}",
  "provider.removeSlotAria": "حذف {label}",
  "provider.editSlotTitle": "تعديل مفتاح المزوّد",
  "provider.addSlotTitle": "إضافة مفتاح ({role})",
  "provider.endpointType": "نوع نقطة نهاية المزوّد",
  "provider.openRouter": "OpenRouter",
  "provider.openAiCompatible": "متوافق مع OpenAI",
  "provider.slotLabel": "اسم المفتاح",
  "provider.slotPlaceholderHost": "مفتاح OpenRouter الأساسي للمضيف",
  "provider.slotPlaceholderGuest": "مفتاح OpenRouter الاحتياطي للضيف",
  "provider.baseUrl": "الرابط الأساسي (Base URL)",
  "provider.modelId": "معرّف النموذج (Model ID)",
  "provider.fetchModels": "جلب النماذج",
  "provider.fetching": "جارٍ الجلب...",
  "provider.availableModels": "المتاح ({filtered}/{total})",
  "provider.freeOnly": "المجانية فقط",
  "provider.freeBadge": "مجاني",
  "provider.apiKey": "مفتاح API",
  "provider.hideKeyAria": "إخفاء مفتاح API",
  "provider.showKeyAria": "إظهار مفتاح API",
  "provider.hide": "إخفاء",
  "provider.show": "إظهار",
  "provider.apiKeyEditPlaceholder": "اتركه فارغًا للإبقاء على المفتاح الحالي",
  "provider.sessionOnlyLabel":
    "الاحتفاظ بمفتاح API الخام في ذاكرة الجلسة فقط (موصى به — يُمسح عند الإغلاق ولا يُكتب كنص عادي على القرص).",
  "provider.cancelEdit": "إلغاء التعديل",
  "provider.updateSlot": "تحديث المفتاح",
  "provider.addSlotBtn": "إضافة المفتاح للمجمّع",

  // SettingsModal
  "settings.title": "إعدادات التطبيق والتشخيص",
  "settings.close": "إغلاق الإعدادات",
  "settings.languageTitle": "لغة الواجهة",
  "settings.languageDesc": "اختر لغة العرض واتجاه النص (RTL / LTR).",
  "settings.langEn": "English",
  "settings.langAr": "العربية",
  "settings.versionTitle": "إصدار ShareAGent",
  "settings.versionDescPrefix": "يتم جلب التحديثات مباشرة من إصدارات",
  "settings.versionDescSuffix": "على GitHub.",
  "settings.checking": "جارٍ الفحص...",
  "settings.checkUpdates": "التحقق من التحديثات",
  "settings.updateTo": "التحديث إلى v{version}",
  "settings.releaseNotesTitle": "الجديد في الإصدار v{version}",
  "settings.noReleaseNotes": "لا توجد ملاحظات إصدار مرفقة.",
  "settings.desktopOnly": "يعمل فحص التحديثات داخل تطبيق سطح المكتب.",
  "settings.newVersionAvailable": "الإصدار الجديد v{version} متاح الآن!",
  "settings.latestVersion": "أنت تستخدم أحدث إصدار (v{version}).",
  "settings.checkFailed": "فشل التحقق من التحديثات.",
  "settings.installFailed": "فشل تثبيت التحديث.",
  "settings.logsTitle": "سجلات التطبيق ({count})",
  "settings.logFile": "ملف السجل: {path}",
  "settings.logsEmpty": "لا توجد أخطاء أو سجلات تشخيص مسجلة حتى الآن.",
};

const TRANSLATIONS: Record<Locale, Record<TranslationKey, string>> = {
  en,
  ar,
};

function detectInitialLocale(): Locale {
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "en" || saved === "ar") {
        return saved;
      }
    } catch {
      // Ignore storage access failures in restricted environments.
    }
    if (
      typeof navigator !== "undefined" &&
      navigator.language?.toLowerCase().startsWith("ar")
    ) {
      return "ar";
    }
  }
  return "en";
}

function applyDocumentLocale(loc: Locale): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.lang = loc;
  root.dir = loc === "ar" ? "rtl" : "ltr";
}

const initialLocale = detectInitialLocale();
applyDocumentLocale(initialLocale);

const [locale, setLocaleSignal] = createSignal<Locale>(initialLocale);

export { locale };

export function setLocale(next: Locale): void {
  setLocaleSignal(next);
  applyDocumentLocale(next);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage access failures.
    }
  }
}

export function t(
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const dict = TRANSLATIONS[locale()] ?? TRANSLATIONS.en;
  let template = dict[key] ?? TRANSLATIONS.en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}

export function roleLabel(role: "host" | "guest" | "agent" | "system"): string {
  return t(`role.${role}`);
}

export function localizeAuthorLabel(
  author: "host" | "guest" | "agent" | "system",
  rawLabel?: string | null,
): string {
  const trimmed = rawLabel?.trim();
  if (!trimmed) return roleLabel(author);
  const lower = trimmed.toLowerCase();
  if (lower === "host" || lower === "guest" || lower === "agent" || lower === "system") {
    return roleLabel(lower);
  }
  if (lower === "quick run") {
    return t("role.quickRun");
  }
  return trimmed;
}

export function formatLocalizedTime(ts: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString(
      locale() === "ar" ? "ar-EG" : undefined,
      {
        hour: "2-digit",
        minute: "2-digit",
      },
    );
  } catch {
    return "";
  }
}
