package il.haruzim.manager;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.content.Intent;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.FrameLayout;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Map;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class MainActivityTest {
    private static final String ORIGIN = "https://haruzim-store.pages.dev";
    private static WebResourceRequest request(String url,String method,boolean frame) {
        return new WebResourceRequest() {
            public Uri getUrl() { return Uri.parse(url); }
            public boolean isForMainFrame() { return frame; }
            public boolean isRedirect() { return false; }
            public boolean hasGesture() { return false; }
            public String getMethod() { return method; }
            public Map<String,String> getRequestHeaders() { return Collections.emptyMap(); }
        };
    }
    private static String text(WebResourceResponse response) throws Exception {
        try (InputStream input = response.getData(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer=new byte[4096]; int read;
            while ((read=input.read(buffer))!=-1) out.write(buffer,0,read);
            return new String(out.toByteArray(),StandardCharsets.UTF_8);
        }
    }
    @Test public void launchesBundledManagerInItsOwnActivityAndOnlySessionPostsUseSite() throws Exception {
        Intent launch=new Intent(RuntimeEnvironment.getApplication(),MainActivity.class);
        launch.putExtra(HaruzimMessagingService.ORDER,"012345678901234567890123");
        try (org.robolectric.android.controller.ActivityController<MainActivity> activity = Robolectric.buildActivity(MainActivity.class,launch).setup()) {
            FrameLayout view=(FrameLayout) ((FrameLayout) activity.get().findViewById(android.R.id.content)).getChildAt(0);
            WebView manager=(WebView)view.getChildAt(0);
            assertEquals(ORIGIN+"/manager/?order=012345678901234567890123",shadowOf(manager).getLastLoadedUrl());
            assertNull(shadowOf(activity.get()).getNextStartedActivity()); // no Chrome Intent
            android.webkit.WebViewClient client=manager.getWebViewClient();
            String html=text(client.shouldInterceptRequest(manager,request(ORIGIN+"/manager/","GET",true)));
            assertTrue(html.contains("/manager/android-native.js"));
            assertFalse(html.contains("/manager/mobile.js"));
            assertTrue(html.contains("worker-src 'none'"));
            assertEquals(404,client.shouldInterceptRequest(manager,request(ORIGIN+"/manager/sw.js","GET",false)).getStatusCode());
            assertEquals(404,client.shouldInterceptRequest(manager,request("https://example.test/","GET",true)).getStatusCode());
            assertNull(client.shouldInterceptRequest(manager,request(ORIGIN+"/manager/session/refresh","POST",false)));
        }
    }
    @Test public void updateMetadataOnlyOpensANewerHaruzimApk() {
        String link="https://github.com/I-L9614/haruzim_market_full/releases/download/admin-android-v2.0.1/Haruzim-Android.apk";
        String metadata="{\"version\":3,\"url\":\""+link+"\"}";
        assertEquals(link,NativeReleaseUpdate.validatedUrl(metadata,2));
        assertNull(NativeReleaseUpdate.validatedUrl(metadata,3));
        assertNull(NativeReleaseUpdate.validatedUrl(metadata.replace("github.com/","github.com.invalid/"),2));
        assertNull(NativeReleaseUpdate.validatedUrl(metadata.replace(".apk",".apk?redirect=1"),2));
    }
    @Test public void publishedStatusOffersOnlyANewerHaruzimApk() throws Exception {
        String link="https://github.com/I-L9614/haruzim_market_full/releases/download/admin-android-v2.0.3/Haruzim-Android.apk";
        String metadata="{\"version\":5,\"name\":\"2.0.3\",\"url\":\""+link+"\"}";
        org.json.JSONObject newer=NativeReleaseUpdate.status(metadata,4);
        assertEquals(link,newer.getString("url"));
        assertEquals("2.0.3",newer.getString("name"));
        assertEquals(4,newer.getInt("installed"));
        org.json.JSONObject current=NativeReleaseUpdate.status(metadata,5);
        assertTrue(current.isNull("url"));
        assertEquals(5,current.getInt("latest"));
        assertTrue(NativeReleaseUpdate.status("{\"version\":9,\"url\":\"https://example.test/Haruzim-Android.apk\"}",4).isNull("url"));
        assertNull(NativeReleaseUpdate.status("not json",4));
    }
    @Test public void aDownloadIsOnlyInstalledWhenItLooksLikeAnApk() {
        assertTrue(ReleaseInstaller.looksLikeApk(new byte[]{'P','K',3,4}));
        assertFalse(ReleaseInstaller.looksLikeApk("<html>".getBytes()));
        assertFalse(ReleaseInstaller.looksLikeApk(new byte[]{'P'}));
        assertFalse(ReleaseInstaller.looksLikeApk(null));
    }
}
