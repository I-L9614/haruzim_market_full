package il.haruzim.manager;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.Set;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String HOST = "haruzim-store.pages.dev";
    private static final String ORIGIN = "https://" + HOST;
    private static final Set<String> SESSION_PATHS = new java.util.HashSet<>(java.util.Arrays.asList(
        "/manager/session/login", "/manager/session/logout", "/manager/session/refresh"));
    private static final int NOTIFICATION_REQUEST = 101, IMAGE_PICK = 102;
    private WebView view;
    private JavaScriptReplyProxy permissionReply;
    private int permissionMessage;
    private ValueCallback<Uri[]> fileResult;
    private String launchOrder;
    private boolean pageReady, launchOrders, keyboardVisible;
    private static long lastUpdateCheck;
    private static String availableUpdate;
    private volatile boolean updateRunning;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setStatusBarColor(Color.rgb(19,33,27));
        getWindow().setNavigationBarColor(Color.rgb(19,33,27));
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(19,33,27));
        ViewCompat.setOnApplyWindowInsetsListener(frame, (surface, window) -> {
            Insets bars = window.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = window.getInsets(WindowInsetsCompat.Type.ime());
            surface.setPadding(bars.left,bars.top,bars.right,Math.max(bars.bottom,ime.bottom));
            boolean shown=window.isVisible(WindowInsetsCompat.Type.ime());
            if (shown != keyboardVisible) {
                keyboardVisible=shown;
                if (view!=null && pageReady) applyKeyboardVisibility();
            }
            return window;
        });
        view = new WebView(this);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        if (BuildConfig.PRIVATE_QA) {
            android.widget.LinearLayout layout = new android.widget.LinearLayout(this);
            layout.setOrientation(android.widget.LinearLayout.VERTICAL);
            android.widget.Button testing = new android.widget.Button(this);
            testing.setText("בדיקת התראות פרטית");
            testing.setOnClickListener(v -> startActivity(new Intent().setClassName(this, "il.haruzim.manager.QaActivity")));
            layout.addView(testing,new android.widget.LinearLayout.LayoutParams(-1,-2));
            layout.addView(view,new android.widget.LinearLayout.LayoutParams(-1,0,1));
            frame.addView(layout,new FrameLayout.LayoutParams(-1,-1));
        } else frame.addView(view, new FrameLayout.LayoutParams(-1,-1));
        setContentView(frame);
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setDomStorageEnabled(true);
        view.getSettings().setAllowFileAccess(false);
        view.getSettings().setAllowContentAccess(true); // content Uris selected by Android's photo picker
        view.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(view,false);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!request.isForMainFrame()) return true;
                if (isSite(uri) && "/manager/".equals(uri.getPath())) return false;
                if ("tel".equals(uri.getScheme()) || (isSite(uri) && "/privacy.html".equals(uri.getPath()))) {
                    try { startActivity(new Intent("tel".equals(uri.getScheme()) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException ignored) { }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView web, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (!isSite(uri)) return req.isForMainFrame() ? denied() : null;
                String path = uri.getEncodedPath();
                if (!req.isForMainFrame() && "POST".equals(req.getMethod()) && SESSION_PATHS.contains(path)) return null;
                if (!"GET".equals(req.getMethod()) || path == null || !path.matches("/[A-Za-z0-9/_.-]+") || path.contains("..")) return denied();
                if (req.isForMainFrame() && !"/manager/".equals(path)) return denied();
                if ("/manager/".equals(path)) path = "/manager/index.html";
                if (!(path.startsWith("/manager/") || "/developer-footer.css".equals(path) || "/itamar-levi-symbol.svg".equals(path))) return denied();
                return bundled(getAssets(),path);
            }
            @Override public void onPageFinished(WebView web,String url) {
                if (url.startsWith(ORIGIN + "/manager/")) {
                    pageReady = true;
                    openPendingOrder();
                    applyKeyboardVisibility();
                    showUpdateWhenReady();
                    CookieManager.getInstance().flush();
                }
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView web, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileResult != null) fileResult.onReceiveValue(null);
                fileResult = callback;
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE);
                try { startActivityForResult(picker, IMAGE_PICK); return true; }
                catch (ActivityNotFoundException e) { fileResult.onReceiveValue(null); fileResult = null; return true; }
            }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(view,"HaruzimAndroid",Collections.singleton(ORIGIN),
                (web,message,source,isMain,reply) -> {
                    if (!isMain || !isSite(source)) return;
                    try { handleMessage(new JSONObject(message.getData()), reply); }
                    catch (Exception ignored) { }
                });
        }
        launchOrder = getOrder(getIntent());
        Uri initial = Uri.parse(ORIGIN + "/manager/");
        if (launchOrder != null) initial = initial.buildUpon().appendQueryParameter("order",launchOrder).build();
        else if (getIntent().getBooleanExtra(HaruzimMessagingService.OPEN_ORDERS,false)) initial=initial.buildUpon().appendQueryParameter("screen","orders").build();
        launchOrder = null;
        view.loadUrl(initial.toString());
    }

    private static boolean isSite(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && HOST.equals(uri.getHost())
            && uri.getUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443);
    }
    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
    }
    private static WebResourceResponse bundled(AssetManager assets,String path) {
        String ext = MimeTypeMap.getFileExtensionFromUrl(path);
        String mime = "js".equals(ext) ? "text/javascript" : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        try { return new WebResourceResponse(mime == null ? "application/octet-stream" : mime,"UTF-8",assets.open(path.substring(1))); }
        catch (IOException e) { return denied(); }
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        launchOrder = getOrder(intent);
        launchOrders = intent != null && intent.getBooleanExtra(HaruzimMessagingService.OPEN_ORDERS,false);
        openPendingOrder();
    }
    private static String getOrder(Intent intent) {
        String order = intent == null ? null : intent.getStringExtra(HaruzimMessagingService.ORDER);
        return HaruzimMessagingService.validOrder(order) ? order : null;
    }
    private void openPendingOrder() {
        if (!pageReady) return;
        if (launchOrder != null) view.evaluateJavascript("window.haruzimOpenOrder?.(" + JSONObject.quote(launchOrder) + ")", null);
        else if (launchOrders) view.evaluateJavascript("window.haruzimAndroidOrders?.()", null);
        launchOrder = null; launchOrders=false;
    }
    @Override protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
    @Override protected void onResume() {
        super.onResume();
        if (view != null && pageReady) view.evaluateJavascript("window.haruzimAndroidResume?.()",null);
        if (!BuildConfig.DEBUG && !BuildConfig.PRIVATE_QA) checkForAppUpdate(false);
    }
    @Override public void onBackPressed() { navigateBack(); }
    private void navigateBack() {
        if (view == null || !pageReady) { moveTaskToBack(true); return; }
        view.evaluateJavascript("window.haruzimAndroidBack?.() === true", result -> {
            if (!"true".equals(result)) moveTaskToBack(true);
        });
    }
    private void applyKeyboardVisibility() {
        view.evaluateJavascript("document.body?.classList.toggle('android-keyboard-open',"+keyboardVisible+")",null);
    }
    private void showUpdateWhenReady() {
        if (pageReady && availableUpdate != null) view.evaluateJavascript("window.haruzimAndroidUpdateReady?.("+JSONObject.quote(availableUpdate)+")",null);
    }
    /** Background check. The automatic one runs at most every six hours; the in-app
     *  "check for updates" button passes true and reports its result to the page. */
    private void checkForAppUpdate(boolean manual) {
        long now=android.os.SystemClock.elapsedRealtime();
        if (!manual && lastUpdateCheck!=0 && now-lastUpdateCheck<6*60*60*1000) return;
        lastUpdateCheck=now;
        if (manual) reportUpdate("checking","");
        new Thread(() -> {
            String status=NativeReleaseUpdate.checkStatus();
            runOnUiThread(() -> {
                if (isFinishing()) return;
                String url=null, name="";
                if (status != null) try {
                    JSONObject parsed=new JSONObject(status);
                    if (!parsed.isNull("url")) url=parsed.optString("url",null);
                    name=parsed.optString("name","");
                } catch (Exception ignored) { }
                availableUpdate=url;
                if (url!=null) showUpdateWhenReady();
                if (!manual) return;
                if (status == null) reportUpdate("unreachable","");
                else if (url == null) reportUpdate("current","");
                else reportUpdate("available",name);
            });
        }).start();
    }
    /** Sends update progress and results to the bundled page. Safe from any thread. */
    void reportUpdate(String state,String detail) {
        runOnUiThread(() -> {
            if (view != null && pageReady) view.evaluateJavascript("window.haruzimAndroidUpdateState?.("
                +JSONObject.quote(state)+","+JSONObject.quote(detail)+")",null);
        });
        if (!"downloading".equals(state)) updateRunning=false;
    }
    private void handleMessage(JSONObject input,JavaScriptReplyProxy reply) {
        int id = input.optInt("id",0);
        switch(input.optString("type")) {
            case "status": answer(reply,id,allowed() ? "allowed" : "denied",null); break;
            case "enable":
                if (FirebaseApp.getApps(this).isEmpty()) { answer(reply,id,null,"התראות האפליקציה עדיין לא הוגדרו."); break; }
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    if (permissionReply != null) { answer(reply,id,null,"יש לסיים קודם את אישור ההרשאה."); break; }
                    permissionReply=reply; permissionMessage=id;
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},NOTIFICATION_REQUEST);
                } else register(reply,id);
                break;
            case "token": register(reply,id); break;
            case "bind":
                String audience = input.optString("value");
                if (!audience.matches("[0-9a-fA-F-]{36}")) { answer(reply,id,null,"לא היה אפשר לשייך את ההתראות לחשבון."); break; }
                HaruzimMessagingService.bind(this,audience);
                answer(reply,id,"ok",null); break;
            case "clear":
                HaruzimMessagingService.bind(this,""); answer(reply,id,"ok",null); break;
            case "readOrder":
                HaruzimMessagingService.readOrder(this,input.optString("value")); answer(reply,id,"ok",null); break;
            case "version":
                try { answer(reply,id,new JSONObject().put("name",BuildConfig.VERSION_NAME).put("code",BuildConfig.VERSION_CODE).toString(),null); }
                catch (Exception ignored) { answer(reply,id,null,"לא היה אפשר לקרוא את גרסת האפליקציה."); }
                break;
            case "checkUpdate": checkForAppUpdate(true); answer(reply,id,"ok",null); break;
            case "downloadUpdate":
                if (startUpdate(availableUpdate)) answer(reply,id,"ok",null);
                else answer(reply,id,null,"העדכון אינו זמין כרגע. בדקו עדכונים ונסו שוב.");
                break;
            case "installUpdate":
                if (startUpdate(input.optString("value"))) answer(reply,id,"ok",null);
                else answer(reply,id,null,"העדכון אינו זמין כרגע. בדקו עדכונים ונסו שוב.");
                break;
            case "dial": {
                String number=input.optString("value").trim().replaceAll("[^0-9+]","");
                if (!number.matches("\\+?[0-9]{6,15}")) { answer(reply,id,null,"מספר הטלפון של הלקוח אינו תקין."); break; }
                try { startActivity(new Intent(Intent.ACTION_DIAL,Uri.parse("tel:"+number))); answer(reply,id,"ok",null); }
                catch (ActivityNotFoundException e) { answer(reply,id,null,"לא נמצאה אפליקציית טלפון במכשיר הזה."); }
                break;
            }
            case "settings":
                Intent settings = Build.VERSION.SDK_INT >= 26
                    ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,getPackageName())
                    : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:"+getPackageName()));
                startActivity(settings); answer(reply,id,"ok",null); break;
            default: answer(reply,id,null,"הפעולה אינה נתמכת.");
        }
    }
    /** Only a URL that this session already validated against the published metadata may
     *  download, and only one download runs at a time. */
    private boolean startUpdate(String url) {
        if (url == null || url.isEmpty() || !url.equals(availableUpdate) || updateRunning) return false;
        updateRunning=true;
        ReleaseInstaller.download(this,url);
        return true;
    }
    private boolean allowed() { return NotificationManagerCompat.from(this).areNotificationsEnabled(); }
    private void register(JavaScriptReplyProxy reply,int id) {
        if (FirebaseApp.getApps(this).isEmpty()) { answer(reply,id,null,"התראות האפליקציה עדיין לא הוגדרו."); return; }
        if (!allowed()) { answer(reply,id,null,"אפשרו התראות ל'ניהול חרוזים' בהגדרות הטלפון."); return; }
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(this, task -> {
            if (task.isSuccessful()) answer(reply,id,task.getResult(),null);
            else answer(reply,id,null,"לא היה אפשר לחבר את המכשיר להתראות. בדקו חיבור ונסו שוב.");
        });
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] values) {
        super.onRequestPermissionsResult(code,names,values);
        if (code != NOTIFICATION_REQUEST || permissionReply == null) return;
        JavaScriptReplyProxy reply=permissionReply; int id=permissionMessage; permissionReply = null;
        register(reply,id);
    }
    @Override protected void onActivityResult(int id,int result,Intent data) {
        super.onActivityResult(id,result,data);
        if (id == IMAGE_PICK && fileResult != null) {
            Uri image = result == RESULT_OK && data != null ? data.getData() : null;
            fileResult.onReceiveValue(image != null && "content".equals(image.getScheme()) ? new Uri[]{ image } : null);
            fileResult = null;
        }
    }
    private static void answer(JavaScriptReplyProxy reply,int id,String value,String error) {
        try { reply.postMessage(new JSONObject().put("id",id).put("value",value).put("error",error).toString()); }
        catch (Exception ignored) { }
    }
}
