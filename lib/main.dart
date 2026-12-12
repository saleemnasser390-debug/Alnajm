import 'dart:collection';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

const _origin = 'http://localhost:8080';
final _server = InAppLocalhostServer(port: 8080, documentRoot: 'assets/www');

const _bridgeJs = r'''
(function () {
  const call = (n, ...a) => window.flutter_inappwebview.callHandler(n, ...a);
  window.open = function (u) { if (u) call('openUrl', String(u)); return null; };
  window.print = function () { call('printPage'); };
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute('download')) {
      const name = this.download || 'file';
      fetch(this.href).then(r => r.blob()).then(b => {
        const fr = new FileReader();
        fr.onload = () => call('saveFile', name, String(fr.result).split(',')[1]);
        fr.readAsDataURL(b);
      }).catch(() => {});
      return;
    }
    return orig.call(this);
  };
})();
''';

const _afterLoadJs = r'''
(function () {
  const s = document.createElement('style');
  s.textContent = '#install-banner{display:none!important}' +
    '*{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}' +
    'input,textarea,[contenteditable]{-webkit-user-select:text;user-select:text}' +
    'html,body{overscroll-behavior:none}';
  document.head.appendChild(s);
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('button,a,.nav-btn')) {
      window.flutter_inappwebview.callHandler('haptic');
    }
  }, true);
})();
(function () {
  if (window.__winInit || typeof window.openSection !== 'function') return;
  window.__winInit = true;
  const orig = window.openSection;
  const nav = document.getElementById('main-nav');
  const st = document.createElement('style');
  st.textContent =
    'header{position:relative!important}' +
    '#main-nav.home{display:grid!important;grid-template-columns:repeat(2,1fr);gap:10px;overflow:visible!important;margin-top:12px}' +
    '#main-nav.home .nav-btn{flex-direction:column;justify-content:center;padding:16px 6px!important;font-size:13px!important;border-radius:18px!important;white-space:normal!important;text-align:center;border:1px solid rgba(212,175,55,.25)!important}' +
    '#main-nav.home .nav-btn i{font-size:24px;display:block;margin-bottom:4px;color:#f3d06b}' +
    '#main-nav .nav-btn[data-tab="dashboard"]{display:none!important}' +
    '#win-bar{display:none;position:fixed;top:0;left:0;right:0;height:56px;z-index:45;align-items:center;gap:10px;padding:0 10px;background:#090a0d;border-bottom:1px solid rgba(212,175,55,.3)}' +
    '#win-back{width:40px;height:40px;border-radius:14px;background:rgba(212,175,55,.15);color:#f3d06b;font-size:16px;display:flex;align-items:center;justify-content:center}' +
    '#win-ico{color:#f3d06b;font-size:16px}' +
    '#win-title{font-weight:800;font-size:15px;color:#f3d06b}' +
    'body.win-open #win-bar{display:flex}' +
    'body.win-open{padding-top:56px}' +
    'body.win-open header,body.win-open #install-banner{display:none!important}' +
    'body.win-open .app-section:not(.hidden){animation:winIn .22s ease-out}' +
    '@keyframes winIn{from{opacity:0;transform:translateX(-28px)}to{opacity:1;transform:none}}';
  document.head.appendChild(st);
  const bar = document.createElement('div');
  bar.id = 'win-bar';
  bar.innerHTML = '<button id="win-back"><i class="fa-solid fa-arrow-right"></i></button><i id="win-ico"></i><span id="win-title"></span>';
  document.body.appendChild(bar);
  const stack = [];
  function ui() {
    const open = stack.length > 0;
    document.body.classList.toggle('win-open', open);
    if (nav) nav.classList.toggle('home', !open);
    if (open) {
      const tab = stack[stack.length - 1];
      const b = document.querySelector('.nav-btn[data-tab="' + tab + '"]');
      document.getElementById('win-title').textContent = b ? b.textContent.trim() : tab;
      const ic = b && b.querySelector('i');
      document.getElementById('win-ico').className = ic ? ic.className : '';
    }
    window.scrollTo(0, 0);
  }
  window.openSection = function (tab) {
    if (tab === 'dashboard') { stack.length = 0; orig('dashboard'); ui(); return; }
    if (stack[stack.length - 1] !== tab) stack.push(tab);
    orig(tab);
    ui();
  };
  window.__najmBack = function () {
    const pm = document.getElementById('print-modal');
    if (pm && !pm.classList.contains('hidden') && typeof closePrintModal === 'function') {
      closePrintModal();
      return true;
    }
    if (window.ERP && ERP.handleBack && ERP.handleBack()) return true;
    if (stack.length) {
      stack.pop();
      orig(stack.length ? stack[stack.length - 1] : 'dashboard');
      ui();
      return true;
    }
    return false;
  };
  document.getElementById('win-back').onclick = function () { window.__najmBack(); };
  ui();
})();
''';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
    statusBarColor: Color(0xFF090A0D),
    statusBarIconBrightness: Brightness.light,
    systemNavigationBarColor: Color(0xFF090A0D),
    systemNavigationBarIconBrightness: Brightness.light,
  ));
  runApp(const App());
}

class App extends StatelessWidget {
  const App({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      title: 'نجم الجملة',
      theme: ThemeData(
        brightness: Brightness.dark,
        scaffoldBackgroundColor: const Color(0xFF090A0D),
        colorScheme: const ColorScheme.dark(primary: Color(0xFFD4AF37)),
      ),
      builder: (context, child) =>
          Directionality(textDirection: TextDirection.rtl, child: child!),
      home: const Home(),
    );
  }
}

class Home extends StatefulWidget {
  const Home({super.key});

  @override
  State<Home> createState() => _HomeState();
}

class _HomeState extends State<Home> with WidgetsBindingObserver {
  InAppWebViewController? _ctl;
  bool _ready = false;
  bool _loading = true;
  String? _error;
  String? _nativeDb;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _start();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused || state == AppLifecycleState.inactive) {
      _ctl?.evaluateJavascript(source: 'window.ERP&&ERP.flush&&ERP.flush()');
    }
  }

  // ---------- قاعدة البيانات على ذاكرة الجهاز (نسخة ثانية + لقطات) ----------
  Future<Directory> _dbDir() async {
    final base = await getApplicationDocumentsDirectory();
    final d = Directory('${base.path}/najm_db');
    if (!await d.exists()) await d.create(recursive: true);
    return d;
  }

  Future<Directory> _snapDir() async {
    final d = await _dbDir();
    final sd = Directory('${d.path}/snapshots');
    if (!await sd.exists()) await sd.create(recursive: true);
    return sd;
  }

  Future<void> _loadNativeDb() async {
    try {
      final d = await _dbDir();
      final f = File('${d.path}/najm_db.json');
      if (await f.exists()) _nativeDb = await f.readAsString();
    } catch (_) {}
  }

  Future<void> _prune(Directory sd, String prefix, int keep) async {
    final files = (await sd.list().toList())
        .whereType<File>()
        .where((f) => f.uri.pathSegments.last.startsWith(prefix))
        .toList()
      ..sort((a, b) => b.path.compareTo(a.path));
    for (final f in files.skip(keep)) {
      try {
        await f.delete();
      } catch (_) {}
    }
  }

  Future<void> _persist(String json) async {
    try {
      final d = await _dbDir();
      final tmp = File('${d.path}/najm_db.tmp');
      await tmp.writeAsString(json, flush: true);
      await tmp.rename('${d.path}/najm_db.json');
      final sd = await _snapDir();
      final n = DateTime.now();
      final day =
          '${n.year}-${n.month.toString().padLeft(2, '0')}-${n.day.toString().padLeft(2, '0')}';
      final f = File('${sd.path}/auto-$day.json');
      if (!await f.exists()) {
        await f.writeAsString(json, flush: true);
        await _prune(sd, 'auto-', 14);
      }
    } catch (_) {}
  }

  Future<void> _snapshot(String label, String json) async {
    try {
      final safe = label.replaceAll(RegExp(r'[^a-z-]'), '');
      final sd = await _snapDir();
      await File('${sd.path}/$safe-${DateTime.now().millisecondsSinceEpoch}.json')
          .writeAsString(json, flush: true);
      await _prune(sd, '$safe-', 5);
    } catch (_) {}
  }

  Future<List<Map<String, dynamic>>> _listSnaps() async {
    final sd = await _snapDir();
    final files = (await sd.list().toList()).whereType<File>().toList()
      ..sort((a, b) => b.path.compareTo(a.path));
    final out = <Map<String, dynamic>>[];
    for (final f in files) {
      out.add({
        'name': f.uri.pathSegments.last,
        'size': await f.length(),
        'ts': (await f.lastModified()).millisecondsSinceEpoch,
      });
    }
    return out;
  }

  Future<String?> _readSnap(String name) async {
    if (name.contains('/') || name.contains('..')) return null;
    final sd = await _snapDir();
    final f = File('${sd.path}/$name');
    return await f.exists() ? await f.readAsString() : null;
  }

  Future<void> _start() async {
    setState(() => _error = null);
    try {
      await _loadNativeDb();
      if (!_server.isRunning()) await _server.start();
      if (mounted) setState(() => _ready = true);
    } catch (e) {
      if (mounted) setState(() => _error = 'تعذر تشغيل التطبيق: $e');
    }
  }

  void _msg(String text) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text)));
  }

  static const MethodChannel _shareChannel = MethodChannel('najm/share');

  Future<void> _shareImage(String name, String b64, String text, String phone) async {
    try {
      final dir = await getTemporaryDirectory();
      final safe = name.replaceAll(RegExp(r'[\\/:*?"<>|]'), '_');
      final file = File('${dir.path}/$safe');
      await file.writeAsBytes(base64Decode(b64));
      var sent = false;
      try {
        sent = (await _shareChannel.invokeMethod<bool>('whatsappImage', {
              'path': file.path,
              'text': text,
              'phone': phone,
            })) ??
            false;
      } catch (_) {
        sent = false;
      }
      if (!sent) {
        await Share.shareXFiles([XFile(file.path, mimeType: 'image/png')], text: text);
      }
    } catch (_) {
      _msg('تعذرت مشاركة الصورة');
    }
  }

  Future<void> _open(String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null) return;
    try {
      final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!ok) _msg('لا يوجد تطبيق لفتح هذا الرابط');
    } catch (_) {
      _msg('لا يوجد تطبيق لفتح هذا الرابط');
    }
  }

  Future<void> _save(String name, String b64) async {
    try {
      final dir = await getTemporaryDirectory();
      final safe = name.replaceAll(RegExp(r'[\\/:*?"<>|]'), '_');
      final file = File('${dir.path}/$safe');
      await file.writeAsBytes(base64Decode(b64));
      final mime = safe.endsWith('.png')
          ? 'image/png'
          : safe.endsWith('.json')
              ? 'application/json'
              : 'application/octet-stream';
      await Share.shareXFiles([XFile(file.path, mimeType: mime)]);
    } catch (_) {
      _msg('فشل حفظ الملف');
    }
  }

  Future<void> _alert(String text) => showDialog<void>(
        context: context,
        builder: (c) => AlertDialog(
          content: Text(text),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c), child: const Text('حسنًا')),
          ],
        ),
      );

  Future<bool> _confirm(String text) async {
    final r = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        content: Text(text),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('إلغاء')),
          TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('موافق')),
        ],
      ),
    );
    return r ?? false;
  }

  Future<String?> _prompt(String text, String? def) {
    final tc = TextEditingController(text: def);
    return showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [Text(text), TextField(controller: tc, autofocus: true)],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('إلغاء')),
          TextButton(onPressed: () => Navigator.pop(c, tc.text), child: const Text('موافق')),
        ],
      ),
    );
  }

  Widget _body() {
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(_error!, textAlign: TextAlign.center),
              const SizedBox(height: 16),
              ElevatedButton(onPressed: _start, child: const Text('إعادة المحاولة')),
            ],
          ),
        ),
      );
    }
    if (!_ready) return const Center(child: CircularProgressIndicator());
    return Stack(
      children: [
        InAppWebView(
          initialUrlRequest: URLRequest(url: WebUri('$_origin/index.html')),
          initialUserScripts: UnmodifiableListView<UserScript>([
            UserScript(
              source: 'window.__NATIVE_DB__ = ${jsonEncode(_nativeDb)};',
              injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
            ),
            UserScript(
              source: _bridgeJs,
              injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
            ),
            UserScript(
              source: _afterLoadJs,
              injectionTime: UserScriptInjectionTime.AT_DOCUMENT_END,
            ),
          ]),
          initialSettings: InAppWebViewSettings(
            javaScriptEnabled: true,
            domStorageEnabled: true,
            databaseEnabled: true,
            useShouldOverrideUrlLoading: true,
            supportZoom: false,
            transparentBackground: true,
            useHybridComposition: true,
            forceDark: ForceDark.OFF,
            algorithmicDarkeningAllowed: false,
            disableContextMenu: true,
            overScrollMode: OverScrollMode.NEVER,
            verticalScrollBarEnabled: false,
            horizontalScrollBarEnabled: false,
          ),
          onWebViewCreated: (c) {
            _ctl = c;
            c.addJavaScriptHandler(
              handlerName: 'openUrl',
              callback: (a) => _open(a.first.toString()),
            );
            c.addJavaScriptHandler(
              handlerName: 'printPage',
              callback: (a) => c.printCurrentPage(),
            );
            c.addJavaScriptHandler(
              handlerName: 'persistDb',
              callback: (a) => _persist(a[0].toString()),
            );
            c.addJavaScriptHandler(
              handlerName: 'snapshotDb',
              callback: (a) => _snapshot(a[0].toString(), a[1].toString()),
            );
            c.addJavaScriptHandler(
              handlerName: 'listSnapshots',
              callback: (a) => _listSnaps(),
            );
            c.addJavaScriptHandler(
              handlerName: 'readSnapshot',
              callback: (a) => _readSnap(a[0].toString()),
            );
            c.addJavaScriptHandler(
              handlerName: 'shareImage',
              callback: (a) => _shareImage(a[0].toString(), a[1].toString(), a[2].toString(), a[3].toString()),
            );
            c.addJavaScriptHandler(
              handlerName: 'haptic',
              callback: (a) => HapticFeedback.selectionClick(),
            );
            c.addJavaScriptHandler(
              handlerName: 'saveFile',
              callback: (a) => _save(a[0].toString(), a[1].toString()),
            );
          },
          shouldOverrideUrlLoading: (c, action) async {
            final url = action.request.url?.toString() ?? '';
            if (url.startsWith(_origin) ||
                url.startsWith('about:') ||
                url.startsWith('blob:') ||
                url.startsWith('data:')) {
              return NavigationActionPolicy.ALLOW;
            }
            await _open(url);
            return NavigationActionPolicy.CANCEL;
          },
          onJsAlert: (c, req) async {
            await _alert(req.message ?? '');
            return JsAlertResponse(
              handledByClient: true,
              action: JsAlertResponseAction.CONFIRM,
            );
          },
          onJsConfirm: (c, req) async {
            final ok = await _confirm(req.message ?? '');
            return JsConfirmResponse(
              handledByClient: true,
              action: ok
                  ? JsConfirmResponseAction.CONFIRM
                  : JsConfirmResponseAction.CANCEL,
            );
          },
          onJsPrompt: (c, req) async {
            final v = await _prompt(req.message ?? '', req.defaultValue);
            return JsPromptResponse(
              handledByClient: true,
              action: v == null
                  ? JsPromptResponseAction.CANCEL
                  : JsPromptResponseAction.CONFIRM,
              value: v,
            );
          },
          onLoadStop: (c, url) {
            if (mounted) setState(() => _loading = false);
          },
          onReceivedError: (c, req, err) {
            if (mounted) setState(() => _loading = false);
          },
        ),
        if (_loading) const LinearProgressIndicator(minHeight: 2),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final c = _ctl;
        if (c != null) {
          final closed = await c.evaluateJavascript(
              source: 'window.__najmBack ? window.__najmBack() : false');
          if (closed == true) return;
        }
        SystemNavigator.pop();
      },
      child: Scaffold(body: SafeArea(child: _body())),
    );
  }
}
