import { useCallback } from 'react';
import { useAppStore } from '../store/useAppStore';
import { AppLanguage, ToolCategoryId, ToolDefinition } from '../types';
import { TOOL_REGISTRY, getCategoryMeta } from './toolRegistry';

export const CATEGORY_TR: Record<ToolCategoryId, string> = {
  organize: 'PDF Organize Et',
  optimize: 'PDF İyileştir',
  'convert-to-pdf': "PDF'ye Dönüştür",
  'convert-from-pdf': "PDF'den Dönüştür",
  edit: 'PDF Düzenle',
  security: 'PDF Güvenliği',
  intelligence: 'PDF Yapay Zeka',
};

export interface LocalizedToolMeta {
  name: string;
  description: string;
  keywords: string[];
}

export const TOOL_TR: Record<string, LocalizedToolMeta> = {
  'merge-pdf': {
    name: 'PDF Birleştir',
    description: 'PDF dosyalarını istediğiniz sırada birleştirin',
    keywords: ['birleştir', 'ekle', 'bütünleştir'],
  },
  'split-pdf': {
    name: 'PDF Böl',
    description: 'Aralık, sayı veya boyuta göre bölün',
    keywords: ['böl', 'ayır', 'parçala', 'boyut'],
  },
  'remove-pages': {
    name: 'Sayfa Sil',
    description: 'İstenmeyen veya boş sayfaları silin',
    keywords: ['sil', 'kaldır', 'boş', 'sayfa'],
  },
  'extract-pages': {
    name: 'Sayfa Ayıkla',
    description: 'Seçili sayfaları yeni PDF olarak çıkarın',
    keywords: ['ayıkla', 'çıkar', 'dışa aktar'],
  },
  'organize-pdf': {
    name: 'Sayfaları Düzenle',
    description: 'Sayfaları sıralayın, döndürün veya ekleyin',
    keywords: ['sırala', 'düzenle', 'döndür', 'ekle'],
  },
  'scan-to-pdf': {
    name: 'Tarayıcıdan PDF',
    description: 'Kamera veya WIA tarayıcıdan tarayın',
    keywords: ['tara', 'tarayıcı', 'kamera', 'belge'],
  },
  'compress-pdf': {
    name: 'PDF Sıkıştır',
    description: 'PDF dosya boyutunu küçültün',
    keywords: ['sıkıştır', 'küçült', 'boyut', 'mb'],
  },
  'repair-pdf': {
    name: 'PDF Onar',
    description: 'Bozuk PDF dosyalarını kurtarın',
    keywords: ['onar', 'tamir', 'kurtar', 'bozuk'],
  },
  'ocr-pdf': {
    name: 'OCR PDF',
    description: "Taranmış PDF'leri aranabilir yapın",
    keywords: ['ocr', 'metin tanıma', 'taranmış', 'ara'],
  },
  'images-to-pdf': {
    name: 'Görsellerden PDF',
    description: 'JPG, PNG, WebP, HEIC veya SVG',
    keywords: ['resim', 'fotoğraf', 'görsel', 'jpg', 'png'],
  },
  'word-to-pdf': {
    name: "Word'den PDF",
    description: '.doc ve .docx dosyalarını dönüştürün',
    keywords: ['word', 'belge', 'docx'],
  },
  'powerpoint-to-pdf': {
    name: "PowerPoint'ten PDF",
    description: '.ppt ve .pptx slaytlarını dönüştürün',
    keywords: ['sunum', 'slayt', 'powerpoint'],
  },
  'excel-to-pdf': {
    name: "Excel'den PDF",
    description: '.xls, .xlsx ve .csv tablolarını dönüştürün',
    keywords: ['excel', 'tablo', 'elektronik tablo', 'csv'],
  },
  'html-to-pdf': {
    name: "HTML'den PDF",
    description: "HTML sayfalarını PDF'ye dönüştürün",
    keywords: ['web', 'html', 'sayfa'],
  },
  'markdown-to-pdf': {
    name: "Markdown'dan PDF",
    description: 'Matematik destekli Markdown dizgisi',
    keywords: ['markdown', 'not', 'matematik', 'katex'],
  },
  'txt-to-pdf': {
    name: "TXT'den PDF",
    description: 'UTF-8 yazı tipli düz metin',
    keywords: ['metin', 'düz metin', 'txt'],
  },
  'epub-to-pdf': {
    name: "EPUB'dan PDF",
    description: 'E-kitapları bölümleriyle dönüştürün',
    keywords: ['ekitap', 'kitap', 'epub'],
  },
  'latex-to-pdf': {
    name: "LaTeX'ten PDF",
    description: ".tex belgelerini PDF'ye derleyin",
    keywords: ['latex', 'tex', 'akademik', 'makale'],
  },
  'email-to-pdf': {
    name: 'E-postadan PDF',
    description: '.eml ve .msg e-postalarını arşivleyin',
    keywords: ['eposta', 'mail', 'outlook'],
  },
  'pdf-to-jpg': {
    name: "PDF'den JPG",
    description: 'Sayfaları JPG görsel olarak kaydedin',
    keywords: ['jpg', 'resim', 'görsel'],
  },
  'pdf-to-png': {
    name: "PDF'den PNG",
    description: 'Kayıpsız PNG sayfa dışa aktarımı',
    keywords: ['png', 'kayıpsız', 'görsel'],
  },
  'pdf-to-word': {
    name: "PDF'den Word",
    description: 'Düzenlenebilir .docx belgesine çevirin',
    keywords: ['word', 'docx', 'düzenlenebilir'],
  },
  'pdf-to-powerpoint': {
    name: "PDF'den PowerPoint",
    description: 'Düzenlenebilir .pptx sunumuna çevirin',
    keywords: ['sunum', 'slayt', 'pptx'],
  },
  'pdf-to-excel': {
    name: "PDF'den Excel",
    description: 'Tabloları .xlsx veya CSV olarak çıkarın',
    keywords: ['excel', 'tablo', 'xlsx', 'csv'],
  },
  'pdf-to-pdfa': {
    name: "PDF'den PDF/A",
    description: 'ISO PDF/A-2b arşiv formatına çevirin',
    keywords: ['arşiv', 'iso', 'pdfa'],
  },
  'pdf-to-txt': {
    name: "PDF'den TXT",
    description: 'Temiz düz metin çıkarın',
    keywords: ['metin', 'txt', 'çıkar'],
  },
  'pdf-to-epub': {
    name: "PDF'den EPUB",
    description: 'Akışkan e-kitap formatına çevirin',
    keywords: ['ekitap', 'kitap', 'kindle', 'epub'],
  },
  'pdf-to-audio': {
    name: "PDF'den Ses",
    description: 'Sesli okuyun veya MP3/WAV kaydedin',
    keywords: ['ses', 'sesli', 'okuma', 'mp3', 'wav'],
  },
  'rotate-pdf': {
    name: 'PDF Döndür',
    description: 'Seçili veya tüm sayfaları döndürün',
    keywords: ['döndür', 'çevir', 'yön'],
  },
  'add-page-numbers': {
    name: 'Sayfa Numarası Ekle',
    description: 'Özel sayfa numaralandırması ekleyin',
    keywords: ['numara', 'sayfa numarası', 'altbilgi', 'üstbilgi'],
  },
  'add-watermark': {
    name: 'Filigran Ekle',
    description: 'Metin veya görsel filigran ekleyin',
    keywords: ['filigran', 'damga', 'taslak', 'gizli'],
  },
  'remove-watermark': {
    name: 'Filigran Kaldır',
    description: 'Kaldırılabilir filigranları temizleyin',
    keywords: ['filigran', 'temizle', 'kaldır'],
  },
  'crop-pdf': {
    name: 'PDF Kırp',
    description: 'Sayfa kenar boşluklarını görsel kırpın',
    keywords: ['kırp', 'kenar', 'kes'],
  },
  'edit-pdf': {
    name: 'PDF Düzenle',
    description: 'Metin, şekil ve çizim düzenleyin',
    keywords: ['düzenle', 'metin', 'çiz', 'not'],
  },
  'pdf-forms': {
    name: 'PDF Formları',
    description: 'Form doldurun, oluşturun veya düzleştirin',
    keywords: ['form', 'doldur', 'onay kutusu'],
  },
  'unlock-pdf': {
    name: 'PDF Kilidini Aç',
    description: 'PDF parola korumasını kaldırın',
    keywords: ['kilit aç', 'şifre kaldır', 'parola'],
  },
  'protect-pdf': {
    name: 'PDF Koru',
    description: 'AES-256 parola ile şifreleyin',
    keywords: ['koru', 'şifrele', 'kilitle', 'parola'],
  },
  'sign-pdf': {
    name: 'PDF İmzala',
    description: 'Görsel ve sertifikalı dijital imza',
    keywords: ['imza', 'imzala', 'sertifika', 'pfx'],
  },
  'redact-pdf': {
    name: 'PDF Karart',
    description: 'Metin ve alanları kalıcı olarak silin',
    keywords: ['karart', 'sansür', 'gizle', 'gizlilik'],
  },
  'compare-pdf': {
    name: 'PDF Karşılaştır',
    description: 'Yan yana metin ve görsel farklar',
    keywords: ['karşılaştır', 'fark', 'değişiklik'],
  },
  'pdf-to-markdown': {
    name: "PDF'den Markdown",
    description: 'Yapılandırılmış Markdown çıkarın',
    keywords: ['markdown', 'yapı', 'md'],
  },
  'math-ocr-latex': {
    name: 'Matematik OCR → LaTeX',
    description: 'Denklemleri LaTeX koduna çevirin',
    keywords: ['matematik', 'denklem', 'formül', 'latex'],
  },
  'ai-summarizer': {
    name: 'YZ Özetleyici',
    description: 'Sayfa kaynakçalı özet oluşturun',
    keywords: ['özet', 'özetle', 'yapay zeka', 'not'],
  },
  'translate-pdf': {
    name: 'PDF Çevir',
    description: 'Düzeni koruyarak belgeyi çevirin',
    keywords: ['çevir', 'çeviri', 'tercüme', 'dil'],
  },
  'pdf-to-flashcards-quiz': {
    name: 'Bilgi Kartı ve Test',
    description: 'Anki desteleri ve testler oluşturun',
    keywords: ['kart', 'bilgi kartı', 'test', 'sınav', 'anki'],
  },
};

const BADGE_TR: Record<string, string> = {
  'Organize PDF': CATEGORY_TR.organize,
  'Optimize PDF': CATEGORY_TR.optimize,
  'Convert to PDF': CATEGORY_TR['convert-to-pdf'],
  'Convert from PDF': CATEGORY_TR['convert-from-pdf'],
  'Edit PDF': CATEGORY_TR.edit,
  'PDF Security': CATEGORY_TR.security,
  'PDF Intelligence': CATEGORY_TR.intelligence,
  'Local X-Ray': 'Yerel X-Ray',
  'Offline Engine': 'Çevrimdışı Motor',
  'Hybrid AI': 'Hibrit YZ',
  Workspace: 'Çalışma Alanı',
};

const TRANSLATIONS = {
  en: {
    // Sidebar
    'sidebar.search': 'Search...',
    'sidebar.searchAria': 'Search tools and commands (Ctrl+K)',
    'sidebar.navAria': 'Workspace navigation',
    'sidebar.allTools': 'All Tools',
    'sidebar.inspectPdf': 'Inspect PDF',
    'sidebar.favorites': 'Favorites',
    'sidebar.categories': 'Categories',
    'sidebar.startingEngine': 'Starting background engine...',
    'sidebar.hybridAi': 'Hybrid AI',
    'sidebar.offline': 'Offline',
    'sidebar.aiPrivacyTitle': 'AI & privacy settings',
    'sidebar.themeToLight': 'Switch to light mode',
    'sidebar.themeToDark': 'Switch to dark mode',
    'sidebar.themeAria': 'Toggle Light or Dark theme (Alt+D)',
    'sidebar.settingsTitle': 'Settings (Ctrl+,)',
    'sidebar.settingsAria': 'Open Settings (Ctrl+,)',

    // Dashboard
    'dashboard.searchCount': 'Search ({count})',
    'dashboard.filterPlaceholder': 'Filter tools...',
    'dashboard.filterAria': 'Filter tools',
    'dashboard.clearSearch': 'Clear search',
    'dashboard.openPdf': 'Open PDF',
    'dashboard.openPdfDialogTitle': 'Open PDF',
    'dashboard.recentDocuments': 'Recent Documents',
    'dashboard.pagesCount': '{count} pages',
    'dashboard.pinFavorite': 'Pin favorite',
    'dashboard.unpinFavorite': 'Unpin favorite',
    'dashboard.emptyFavorites':
      'No pinned tools yet. Hover over any tool and click the star icon to pin it here.',
    'dashboard.emptySearch': 'No tools matched "{query}".',
    'dashboard.clearFilter': 'Clear filter',

    // Settings
    'settings.title': 'Settings',
    'settings.closeAria': 'Close settings',
    'settings.close': 'Close',
    'settings.language': 'Language',
    'settings.languageDesc': 'Interface language',
    'settings.theme': 'Theme',
    'settings.themeDesc': 'Light or dark interface',
    'settings.light': 'Light',
    'settings.dark': 'Dark',
    'settings.saveFolder': 'Save folder',
    'settings.askEveryTime': 'Ask every time',
    'settings.selectFolderTitle': 'Select Default Save Folder',
    'settings.clear': 'Clear',
    'settings.choose': 'Choose...',
    'settings.aiMode': 'AI mode',
    'settings.aiModeOfflineDesc': 'Local engines only',
    'settings.aiModeHybridDesc': 'Allow opt-in cloud API',
    'settings.offline': 'Offline',
    'settings.hybrid': 'Hybrid',
    'settings.webSub': 'Web subscription',
    'settings.webSubDesc': 'Default chat when bridging without an API key',
    'settings.localOllama': 'Local Ollama',
    'settings.optional': '(optional)',
    'settings.test': 'Test',
    'settings.checking': 'Checking...',
    'settings.ollamaConnectedCount': 'Connected ({count} installed)',
    'settings.ollamaConnectedEmpty': 'Connected (no models pulled yet)',
    'settings.ollamaNotRunning': 'Not running on this URL',
    'settings.serverUrl': 'Server URL',
    'settings.model': 'Model',
    'settings.cloudApi': 'Cloud API',
    'settings.provider': 'Provider',
    'settings.apiKey': 'API key',
    'settings.apiKeyPlaceholder': 'Stored locally on this PC',
    'settings.cloudConsent':
      'Allow sending extracted text or snips to this cloud provider when using AI tools.',

    // Command Palette
    'palette.aria': 'Quick Jump Command Palette',
    'palette.placeholder': 'Jump to any of 45 PDF tools or quick actions...',
    'palette.inputAria': 'Search tools and commands',
    'palette.empty': 'No matching tools or commands for "{query}".',
    'palette.footerNav': '↑↓ Navigate • Enter Open',
    'palette.footerShortcuts':
      'Shortcuts: Ctrl+K Search • Ctrl+O Open PDF • Ctrl+, Settings • Alt+D Theme',
    'palette.action.openPdf': 'Open PDF...',
    'palette.action.openPdfSub': 'Select a PDF to inspect structure and pages',
    'palette.action.allTools': 'All Tools',
    'palette.action.allToolsSub': 'Browse all 45 tools across 7 categories',
    'palette.action.inspect': 'Inspect PDF',
    'palette.action.inspectSub': 'View metadata, fonts, security flags, and thumbnails',
    'palette.action.favorites': 'Favorites',
    'palette.action.favoritesSub': 'View pinned tools',
    'palette.action.toLight': 'Switch to Light Mode',
    'palette.action.toDark': 'Switch to Dark Mode',
    'palette.action.themeSub': 'Toggle light and dark appearance',
    'palette.action.settings': 'Open Settings',
    'palette.action.settingsSub': 'Configure output folder and offline/hybrid AI',
    'palette.badge.action': 'Action',
    'palette.badge.view': 'View',
    'palette.badge.theme': 'Theme',
    'palette.badge.settings': 'Settings',

    // Shell / Layout / App
    'app.openPdfDocTitle': 'Open PDF Document',
    'app.loadingWorkspace': 'Loading tool workspace...',
    'app.scheduledBadge': 'Scheduled: Milestone {milestone}',
    'app.plannedMilestone': 'Planned for Milestone {milestone} (Zero-stub build policy)',
    'app.openInspector': 'Open Workspace & X-Ray',
    'app.backToAllTools': 'Back to All Tools',
    'error.title': 'Workspace View Interrupted',
    'error.fallbackMsg': 'Unexpected rendering error in this tool workspace.',
    'error.reload': 'Reload View',
    'error.allTools': 'All Tools',

    // Common Components
    'dropzone.defaultTitle': 'Drop PDF file(s) here',
    'dropzone.defaultSubtitle': 'Processed locally on your PC — private and fast',
    'dropzone.selectFiles': 'Select Files',
    'dropzone.selectFile': 'Select File',
    'dropzone.supported': 'Supported',
    'dropzone.chooseFiles': 'Choose Files',
    'dropzone.chooseFile': 'Choose File',
    'job.cancel': 'Cancel',
    'job.dismiss': 'Dismiss',
    'result.showInFolder': 'Show in Folder',
    'result.openFile': 'Open File',

    // Web Subscription Bridge
    'webBridge.defaultTitle': 'Use Web Subscription',
    'webBridge.defaultHelper':
      'Copies a ready prompt and opens your browser session so no API key is needed.',
    'webBridge.defaultImportLabel': 'Import Reply',
    'webBridge.defaultImportHint':
      'Paste the reply from Gemini, Claude, or ChatGPT here...',
    'webBridge.copy': 'Copy',
    'webBridge.copyOnlyTitle': 'Copy prompt only',
    'webBridge.trimmed': ' (trimmed to fit context)',
    'webBridge.copiedOpen':
      'Copied prompt ({pages} page{plural}{trim}). Paste in {service}, then paste reply below.',
    'webBridge.copiedOnly': 'Copied prompt ({pages} page{plural}{trim}).',
    'webBridge.imported': 'Imported reply cleanly.',
    'webBridge.prepareErr': 'Failed to prepare prompt.',
    'webBridge.importErr': 'Could not import reply.',

    // OCR Tool
    'ocr.changePdf': 'Change PDF',
    'ocr.textDetected': 'Searchable text layer detected',
    'ocr.imageScanDetected': 'Image-only scan detected — ready for OCR',
    'ocr.pagesWord': 'page(s)',
    'ocr.modeTitle': 'OCR Mode',
    'ocr.smartAuto': 'Smart Auto:',
    'ocr.smartAutoDesc': 'Skip pages that already contain text',
    'ocr.forceAll': 'Force All Pages:',
    'ocr.forceAllDesc': 'Re-OCR every selected page',
    'ocr.dpiLabel': 'Render Resolution (DPI)',
    'ocr.dpi150': '150 DPI (Fast)',
    'ocr.dpi200': '200 DPI (Balanced — Recommended)',
    'ocr.dpi300': '300 DPI (Small Print / High Accuracy)',
    'ocr.pageRange': 'Page Range',
    'ocr.pageRangePlaceholder': 'all or 1-5, 8',
    'ocr.confidence': 'Confidence Filter',
    'ocr.runOffline': 'Run Offline OCR',
    'ocr.webSectionTitle': 'Web AI OCR (Turkish / High Accuracy)',
    'ocr.revealPdf': 'Reveal PDF',
    'ocr.revealTitle': 'Open folder to drag PDF into your browser AI chat',
    'ocr.langTurkish': 'Turkish',
    'ocr.langAuto': 'Auto Detect',
    'ocr.langEnglish': 'English',
    'ocr.langGerman': 'German',
    'ocr.langFrench': 'French',
    'ocr.langArabic': 'Arabic',
    'ocr.langSpanish': 'Spanish',
    'ocr.langRussian': 'Russian',
    'ocr.fmtSearchable': 'Searchable PDF',
    'ocr.fmtClean': 'Clean Text PDF',
    'ocr.fmtTxt': 'Plain Text (.txt)',
    'ocr.fmtMd': 'Markdown (.md)',
    'ocr.webTitle': 'Web Subscription OCR',
    'ocr.webHelper':
      'Copies prompt & opens your AI chat. Upload/drag this PDF there, copy the reply, then paste below.',
    'ocr.webImportLabel': 'Apply to Output File',
    'ocr.webImportHint': 'Paste transcribed text with [p. X] headers here...',
    'ocr.webSavedTitle': 'Web AI OCR Saved',
    'ocr.offlineReadyTitle': 'Searchable OCR PDF Ready',
    'ocr.dropTitle': 'Drop a scanned PDF for offline OCR',
    'ocr.dropSubtitle':
      'Powered by local RapidOCR ONNX models — zero cloud upload required.',
    'ocr.loadingPages': 'Loading PDF pages...',

    // AI Tools
    'ai.changePdf': 'Change PDF',
    'ai.settings': 'AI Settings',
    'ai.engineMode': 'AI Engine Mode',
    'ai.pageRange': 'Page Range',
    'ai.copy': 'Copy',
    'ai.copied': 'Copied',
    'ai.exportMd': 'Export .MD',
    'ai.exportPdf': 'Export .PDF',
    'ai.originalDoc': 'Original Document',
    'ai.translated': 'Translated',
    'ai.summarize.style': 'Summary Style',
    'ai.summarize.keyPoints': 'Key Points',
    'ai.summarize.outputLang': 'Output Language',
    'ai.summarize.run': 'Summarize PDF',
    'ai.summarize.running': 'Summarizing...',
    'ai.summarize.panelTitle': 'Summary & Page Citations',
    'ai.summarize.jumpPage': 'Jump to cited page:',
    'ai.summarize.webHint':
      'Paste summary Markdown returned by Gemini, Claude, or ChatGPT...',
    'ai.summarize.dropTitle': 'Drop PDF file to summarize',
    'ai.summarize.dropSub':
      'Works 100% offline by default with optional local Ollama or consented Cloud APIs.',
    'ai.translate.targetLang': 'Target Language',
    'ai.translate.outputMode': 'Output Mode',
    'ai.translate.modePdf': 'Layout-Preserving PDF',
    'ai.translate.modeMd': 'Bilingual Table (.md)',
    'ai.translate.run': 'Translate to {lang}',
    'ai.translate.running': 'Translating...',
    'ai.translate.webHint':
      'Paste translated Markdown returned by Gemini, Claude, or ChatGPT...',
    'ai.translate.dropTitle': 'Drop PDF file to translate',
    'ai.translate.dropSub':
      'Replaces text cleanly inside original page boxes while preserving figures and layout.',
    'ai.study.mode': 'Mode',
    'ai.study.difficulty': 'Difficulty',
    'ai.study.cards': 'Cards',
    'ai.study.questions': 'Questions',
    'ai.study.provider': 'AI Provider',
    'ai.study.run': 'Generate Flashcards & Quiz',
    'ai.study.running': 'Generating Study Set...',
    'ai.study.webHint':
      'Paste the JSON study deck from Gemini, Claude, or ChatGPT...',
    'ai.study.exportCards': 'Export Flashcards',
    'ai.study.includeKey': 'Include Answer Key Page',
    'ai.study.exportQuiz': 'Export Printable Quiz PDF',
    'ai.study.dropTitle': 'Drop PDF study material here',
    'ai.study.dropSub':
      'Builds Anki .apkg decks, interactive flip cards, and graded practice exams.',
  },
  tr: {
    // Sidebar
    'sidebar.search': 'Ara...',
    'sidebar.searchAria': 'Araçları ve komutları ara (Ctrl+K)',
    'sidebar.navAria': 'Çalışma alanı gezintisi',
    'sidebar.allTools': 'Tüm Araçlar',
    'sidebar.inspectPdf': 'PDF İncele',
    'sidebar.favorites': 'Favoriler',
    'sidebar.categories': 'Kategoriler',
    'sidebar.startingEngine': 'Arka plan motoru başlatılıyor...',
    'sidebar.hybridAi': 'Hibrit YZ',
    'sidebar.offline': 'Çevrimdışı',
    'sidebar.aiPrivacyTitle': 'Yapay zeka ve gizlilik ayarları',
    'sidebar.themeToLight': 'Açık temaya geç',
    'sidebar.themeToDark': 'Koyu temaya geç',
    'sidebar.themeAria': 'Açık veya Koyu temayı değiştir (Alt+D)',
    'sidebar.settingsTitle': 'Ayarlar (Ctrl+,)',
    'sidebar.settingsAria': 'Ayarları Aç (Ctrl+,)',

    // Dashboard
    'dashboard.searchCount': 'Arama ({count})',
    'dashboard.filterPlaceholder': 'Araç filtrele...',
    'dashboard.filterAria': 'Araç filtrele',
    'dashboard.clearSearch': 'Aramayı temizle',
    'dashboard.openPdf': 'PDF Aç',
    'dashboard.openPdfDialogTitle': 'PDF Aç',
    'dashboard.recentDocuments': 'Son Belgeler',
    'dashboard.pagesCount': '{count} sayfa',
    'dashboard.pinFavorite': 'Favorilere ekle',
    'dashboard.unpinFavorite': 'Favorilerden çıkar',
    'dashboard.emptyFavorites':
      'Henüz sabitlenmiş araç yok. Bir aracın üzerine gelip yıldız simgesine tıklayarak buraya ekleyebilirsiniz.',
    'dashboard.emptySearch': '"{query}" ile eşleşen araç bulunamadı.',
    'dashboard.clearFilter': 'Filtreyi temizle',

    // Settings
    'settings.title': 'Ayarlar',
    'settings.closeAria': 'Ayarları kapat',
    'settings.close': 'Kapat',
    'settings.language': 'Dil',
    'settings.languageDesc': 'Arayüz dili',
    'settings.theme': 'Tema',
    'settings.themeDesc': 'Açık veya koyu arayüz',
    'settings.light': 'Açık',
    'settings.dark': 'Koyu',
    'settings.saveFolder': 'Kayıt klasörü',
    'settings.askEveryTime': 'Her seferinde sor',
    'settings.selectFolderTitle': 'Varsayılan Kayıt Klasörünü Seç',
    'settings.clear': 'Temizle',
    'settings.choose': 'Seç...',
    'settings.aiMode': 'Yapay zeka modu',
    'settings.aiModeOfflineDesc': 'Yalnızca yerel motorlar',
    'settings.aiModeHybridDesc': 'İsteğe bağlı bulut API izni',
    'settings.offline': 'Çevrimdışı',
    'settings.hybrid': 'Hibrit',
    'settings.webSub': 'Web aboneliği',
    'settings.webSubDesc': 'API anahtarı olmadan bağlanılacak varsayılan sohbet',
    'settings.localOllama': 'Yerel Ollama',
    'settings.optional': '(isteğe bağlı)',
    'settings.test': 'Test Et',
    'settings.checking': 'Kontrol ediliyor...',
    'settings.ollamaConnectedCount': 'Bağlandı ({count} model yüklü)',
    'settings.ollamaConnectedEmpty': 'Bağlandı (henüz model indirilmemiş)',
    'settings.ollamaNotRunning': 'Bu adreste çalışmıyor',
    'settings.serverUrl': 'Sunucu Adresi',
    'settings.model': 'Model',
    'settings.cloudApi': 'Bulut API',
    'settings.provider': 'Sağlayıcı',
    'settings.apiKey': 'API anahtarı',
    'settings.apiKeyPlaceholder': 'Bu bilgisayarda yerel olarak saklanır',
    'settings.cloudConsent':
      'Yapay zeka araçlarını kullanırken çıkarılan metin veya kesitlerin seçili bulut sağlayıcısına gönderilmesine izin ver.',

    // Command Palette
    'palette.aria': 'Hızlı Komut Paleti',
    'palette.placeholder': '45 PDF aracına veya hızlı eylemlere git...',
    'palette.inputAria': 'Araç ve komut ara',
    'palette.empty': '"{query}" için eşleşen araç veya komut yok.',
    'palette.footerNav': '↑↓ Gezin • Enter Aç',
    'palette.footerShortcuts':
      'Kısayollar: Ctrl+K Ara • Ctrl+O PDF Aç • Ctrl+, Ayarlar • Alt+D Tema',
    'palette.action.openPdf': 'PDF Aç...',
    'palette.action.openPdfSub': 'Yapıyı ve sayfaları incelemek için PDF seçin',
    'palette.action.allTools': 'Tüm Araçlar',
    'palette.action.allToolsSub': '7 kategorideki tüm 45 aracı görüntüleyin',
    'palette.action.inspect': 'PDF İncele',
    'palette.action.inspectSub':
      'Üstveri, yazı tipleri, güvenlik bayrakları ve küçük resimler',
    'palette.action.favorites': 'Favoriler',
    'palette.action.favoritesSub': 'Sabitlenmiş araçları görüntüle',
    'palette.action.toLight': 'Açık Temaya Geç',
    'palette.action.toDark': 'Koyu Temaya Geç',
    'palette.action.themeSub': 'Açık ve koyu görünümü değiştir',
    'palette.action.settings': 'Ayarları Aç',
    'palette.action.settingsSub':
      'Kayıt klasörünü ve çevrimdışı/hibrit yapay zekayı yapılandır',
    'palette.badge.action': 'Eylem',
    'palette.badge.view': 'Görünüm',
    'palette.badge.theme': 'Tema',
    'palette.badge.settings': 'Ayarlar',

    // Shell / Layout / App
    'app.openPdfDocTitle': 'PDF Belgesi Aç',
    'app.loadingWorkspace': 'Araç çalışma alanı yükleniyor...',
    'app.scheduledBadge': 'Planlandı: Aşama {milestone}',
    'app.plannedMilestone': 'Aşama {milestone} için planlandı',
    'app.openInspector': 'Çalışma Alanını ve X-Ray Aç',
    'app.backToAllTools': 'Tüm Araçlara Dön',
    'error.title': 'Çalışma Alanı Görünümü Kesintiye Uğradı',
    'error.fallbackMsg': 'Bu araç çalışma alanında beklenmeyen bir görüntüleme hatası oluştu.',
    'error.reload': 'Görünümü Yenile',
    'error.allTools': 'Tüm Araçlar',

    // Common Components
    'dropzone.defaultTitle': 'PDF dosyalarını buraya bırakın',
    'dropzone.defaultSubtitle': 'Bilgisayarınızda yerel olarak işlenir — gizli ve hızlı',
    'dropzone.selectFiles': 'Dosya Seç',
    'dropzone.selectFile': 'Dosya Seç',
    'dropzone.supported': 'Desteklenen',
    'dropzone.chooseFiles': 'Dosya Seç',
    'dropzone.chooseFile': 'Dosya Seç',
    'job.cancel': 'İptal',
    'job.dismiss': 'Kapat',
    'result.showInFolder': 'Klasörde Göster',
    'result.openFile': 'Dosyayı Aç',

    // Web Subscription Bridge
    'webBridge.defaultTitle': 'Web Aboneliğini Kullan',
    'webBridge.defaultHelper':
      'Hazır istemi kopyalar ve API anahtarı gerekmeden tarayıcı oturumunuzu açar.',
    'webBridge.defaultImportLabel': 'Yanıtı İçe Aktar',
    'webBridge.defaultImportHint':
      'Gemini, Claude veya ChatGPT yanıtını buraya yapıştırın...',
    'webBridge.copy': 'Kopyala',
    'webBridge.copyOnlyTitle': 'Yalnızca istemi kopyala',
    'webBridge.trimmed': ' (bağlama sığdırmak için kırpıldı)',
    'webBridge.copiedOpen':
      'İstem kopyalandı ({pages} sayfa{trim}). {service} içine yapıştırın, ardından yanıtı aşağıya yapıştırın.',
    'webBridge.copiedOnly': 'İstem kopyalandı ({pages} sayfa{trim}).',
    'webBridge.imported': 'Yanıt başarıyla içe aktarıldı.',
    'webBridge.prepareErr': 'İstem hazırlanamadı.',
    'webBridge.importErr': 'Yanıt içe aktarılamadı.',

    // OCR Tool
    'ocr.changePdf': 'PDF Değiştir',
    'ocr.textDetected': 'Aranabilir metin katmanı algılandı',
    'ocr.imageScanDetected': 'Yalnızca görsel tarama algılandı — OCR için hazır',
    'ocr.pagesWord': 'sayfa',
    'ocr.modeTitle': 'OCR Modu',
    'ocr.smartAuto': 'Akıllı Otomatik:',
    'ocr.smartAutoDesc': 'Zaten metin içeren sayfaları atla',
    'ocr.forceAll': 'Tüm Sayfaları Zorla:',
    'ocr.forceAllDesc': 'Seçili her sayfada OCR çalıştır',
    'ocr.dpiLabel': 'Çözünürlük (DPI)',
    'ocr.dpi150': '150 DPI (Hızlı)',
    'ocr.dpi200': '200 DPI (Dengeli — Önerilen)',
    'ocr.dpi300': '300 DPI (Küçük Yazı / Yüksek Doğruluk)',
    'ocr.pageRange': 'Sayfa Aralığı',
    'ocr.pageRangePlaceholder': 'tümü veya 1-5, 8',
    'ocr.confidence': 'Güven Eşiği',
    'ocr.runOffline': 'Çevrimdışı OCR Çalıştır',
    'ocr.webSectionTitle': 'Web YZ OCR (Türkçe / Yüksek Doğruluk)',
    'ocr.revealPdf': "PDF'yi Göster",
    'ocr.revealTitle':
      "PDF'yi tarayıcıdaki yapay zeka sohbetine sürüklemek için klasörü aç",
    'ocr.langTurkish': 'Türkçe',
    'ocr.langAuto': 'Otomatik Algıla',
    'ocr.langEnglish': 'İngilizce',
    'ocr.langGerman': 'Almanca',
    'ocr.langFrench': 'Fransızca',
    'ocr.langArabic': 'Arapça',
    'ocr.langSpanish': 'İspanyolca',
    'ocr.langRussian': 'Rusça',
    'ocr.fmtSearchable': 'Aranabilir PDF',
    'ocr.fmtClean': 'Temiz Metin PDF',
    'ocr.fmtTxt': 'Düz Metin (.txt)',
    'ocr.fmtMd': 'Markdown (.md)',
    'ocr.webTitle': 'Web Aboneliği ile OCR',
    'ocr.webHelper':
      'İstemi kopyalar ve sohbeti açar. Bu PDF dosyasını oraya yükleyin, yanıtı kopyalayıp aşağıya yapıştırın.',
    'ocr.webImportLabel': 'Çıktı Dosyasına Uygula',
    'ocr.webImportHint': '[p. X] başlıklarıyla metni buraya yapıştırın...',
    'ocr.webSavedTitle': 'Web YZ OCR Kaydedildi',
    'ocr.offlineReadyTitle': 'Aranabilir OCR PDF Hazır',
    'ocr.dropTitle': 'Çevrimdışı OCR için taranmış PDF bırakın',
    'ocr.dropSubtitle':
      'Yerel RapidOCR ONNX modelleri ile çalışır — buluta dosya yüklenmez.',
    'ocr.loadingPages': 'PDF sayfaları yükleniyor...',

    // AI Tools
    'ai.changePdf': 'PDF Değiştir',
    'ai.settings': 'YZ Ayarları',
    'ai.engineMode': 'YZ Motor Modu',
    'ai.pageRange': 'Sayfa Aralığı',
    'ai.copy': 'Kopyala',
    'ai.copied': 'Kopyalandı',
    'ai.exportMd': '.MD Dışa Aktar',
    'ai.exportPdf': '.PDF Dışa Aktar',
    'ai.originalDoc': 'Orijinal Belge',
    'ai.translated': 'Çeviri',
    'ai.summarize.style': 'Özet Stili',
    'ai.summarize.keyPoints': 'Ana Nokta Sayısı',
    'ai.summarize.outputLang': 'Çıktı Dili',
    'ai.summarize.run': "PDF'yi Özetle",
    'ai.summarize.running': 'Özetleniyor...',
    'ai.summarize.panelTitle': 'Özet ve Sayfa Kaynakçası',
    'ai.summarize.jumpPage': 'Kaynak sayfaya git:',
    'ai.summarize.webHint':
      'Gemini, Claude veya ChatGPT tarafından döndürülen Markdown özetini yapıştırın...',
    'ai.summarize.dropTitle': 'Özetlemek için PDF dosyası bırakın',
    'ai.summarize.dropSub':
      'Varsayılan olarak %100 çevrimdışı çalışır; isteğe bağlı Ollama veya onaylı Bulut API destekler.',
    'ai.translate.targetLang': 'Hedef Dil',
    'ai.translate.outputMode': 'Çıktı Modu',
    'ai.translate.modePdf': 'Düzeni Koruyan PDF',
    'ai.translate.modeMd': 'İki Dilli Tablo (.md)',
    'ai.translate.run': '{lang} Diline Çevir',
    'ai.translate.running': 'Çevriliyor...',
    'ai.translate.webHint':
      'Gemini, Claude veya ChatGPT tarafından döndürülen çeviriyi yapıştırın...',
    'ai.translate.dropTitle': 'Çevirmek için PDF dosyası bırakın',
    'ai.translate.dropSub':
      'Şekilleri ve sayfa düzenini koruyarak metni orijinal kutular içinde değiştirir.',
    'ai.study.mode': 'Mod',
    'ai.study.difficulty': 'Zorluk',
    'ai.study.cards': 'Kart Sayısı',
    'ai.study.questions': 'Soru Sayısı',
    'ai.study.provider': 'YZ Sağlayıcı',
    'ai.study.run': 'Bilgi Kartı ve Test Oluştur',
    'ai.study.running': 'Çalışma Seti Hazırlanıyor...',
    'ai.study.webHint':
      "Gemini, Claude veya ChatGPT'den alınan JSON çalışma setini yapıştırın...",
    'ai.study.exportCards': 'Bilgi Kartlarını Dışa Aktar',
    'ai.study.includeKey': 'Cevap Anahtarı Sayfasını Ekle',
    'ai.study.exportQuiz': 'Yazdırılabilir Test PDF Kaydet',
    'ai.study.dropTitle': 'Ders çalışma PDF dosyasını buraya bırakın',
    'ai.study.dropSub':
      'Anki .apkg desteleri, etkileşimli kartlar ve puanlanan deneme sınavları üretir.',
  },
} as const;

export type TranslationKey = keyof typeof TRANSLATIONS.en;

function formatString(
  template: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return template;
  let out = template;
  for (const [k, v] of Object.entries(vars)) {
    out = out.replaceAll(`{${k}}`, String(v));
  }
  return out;
}

export function translateKey(
  lang: AppLanguage,
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  const dict = TRANSLATIONS[lang] ?? TRANSLATIONS.en;
  const raw = dict[key] ?? TRANSLATIONS.en[key] ?? key;
  return formatString(raw, vars);
}

export function getCategoryLabel(
  lang: AppLanguage,
  categoryId: ToolCategoryId
): string {
  if (lang === 'tr') {
    return CATEGORY_TR[categoryId] ?? getCategoryMeta(categoryId).label;
  }
  return getCategoryMeta(categoryId).label;
}

export function getToolText(
  lang: AppLanguage,
  tool: ToolDefinition
): { name: string; description: string } {
  if (lang === 'tr') {
    const tr = TOOL_TR[tool.id];
    if (tr) {
      return { name: tr.name, description: tr.description };
    }
  }
  return { name: tool.name, description: tool.description };
}

export function matchesToolQuery(tool: ToolDefinition, query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  const qEn = q.toLowerCase();
  const qTr = q.toLocaleLowerCase('tr-TR');
  const tr = TOOL_TR[tool.id];
  const fields = [
    tool.name,
    tool.description,
    ...tool.keywords,
    ...(tr ? [tr.name, tr.description, ...tr.keywords] : []),
  ];
  return fields.some((f) => {
    const lowerEn = f.toLowerCase();
    const lowerTr = f.toLocaleLowerCase('tr-TR');
    return lowerEn.includes(qEn) || lowerTr.includes(qTr);
  });
}

export function translateWorkspaceHeader(
  lang: AppLanguage,
  toolId: string | undefined,
  title: string,
  subtitle: string,
  badgeText?: string
): { title: string; subtitle: string; badgeText?: string } {
  if (lang !== 'tr') {
    return { title, subtitle, badgeText };
  }

  let nextTitle = title;
  let nextSubtitle = subtitle;
  const matchedTool = toolId
    ? TOOL_REGISTRY.find((item) => item.id === toolId)
    : TOOL_REGISTRY.find(
        (item) => item.name.toLowerCase() === title.trim().toLowerCase()
      );

  if (matchedTool) {
    const tr = TOOL_TR[matchedTool.id];
    if (tr) {
      nextTitle = tr.name;
      nextSubtitle = tr.description;
    }
  } else if (title === 'Inspect PDF' || title === 'PDF Inspector & X-Ray') {
    nextTitle = 'PDF İncele';
    nextSubtitle = 'Üstveri, sayfa yapısı, katmanlar ve yerel X-Ray analizi';
  }

  const nextBadge = badgeText ? BADGE_TR[badgeText] ?? badgeText : undefined;
  return { title: nextTitle, subtitle: nextSubtitle, badgeText: nextBadge };
}

export function useI18n() {
  const lang = useAppStore((s) => s.settings.language ?? 'en');
  const isTr = lang === 'tr';

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) =>
      translateKey(lang, key, vars),
    [lang]
  );

  const categoryLabel = useCallback(
    (categoryId: ToolCategoryId) => getCategoryLabel(lang, categoryId),
    [lang]
  );

  const toolText = useCallback(
    (tool: ToolDefinition) => getToolText(lang, tool),
    [lang]
  );

  const translateHeader = useCallback(
    (
      toolId: string | undefined,
      title: string,
      subtitle: string,
      badgeText?: string
    ) => translateWorkspaceHeader(lang, toolId, title, subtitle, badgeText),
    [lang]
  );

  return {
    lang,
    isTr,
    t,
    categoryLabel,
    toolText,
    toolMatchesQuery: matchesToolQuery,
    translateHeader,
  };
}
