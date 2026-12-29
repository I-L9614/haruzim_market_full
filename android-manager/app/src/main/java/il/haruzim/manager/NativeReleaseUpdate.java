package il.haruzim.manager;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

final class NativeReleaseUpdate {
    static final String METADATA_URL = "https://haruzim-store.pages.dev/manager/android-shell.json";
    private NativeReleaseUpdate() {}
    static String validatedUrl(String json,int installed) {
        try {
            JSONObject metadata=new JSONObject(json);
            if (metadata.optInt("version",0)<=installed) return null;
            String destination=metadata.getString("url"); URI uri=new URI(destination);
            if (!"https".equals(uri.getScheme()) || !"github.com".equals(uri.getHost()) || uri.getPort()!=-1
                || uri.getUserInfo()!=null || uri.getRawQuery()!=null || uri.getRawFragment()!=null) return null;
            return uri.getRawPath().matches("/I-L9614/haruzim_market_full/releases/download/admin-android-v[0-9]+\\.[0-9]+\\.[0-9]+/Haruzim-Android\\.apk")?destination:null;
        } catch (Exception ignored) { return null; }
    }
    /** Published metadata as the app may act on it: the installed code, the published code,
     *  the published version name, and the download URL only when it is a newer, exact
     *  Haruzim Android release asset. Null when the metadata cannot be trusted. */
    static JSONObject status(String json,int installed) {
        try {
            JSONObject metadata=new JSONObject(json);
            int latest=metadata.optInt("version",0);
            String url=validatedUrl(json,installed);
            return new JSONObject().put("installed",installed).put("latest",latest)
                .put("name",metadata.optString("name",""))
                .put("url",url==null?JSONObject.NULL:url);
        } catch (Exception ignored) { return null; }
    }
    static String checkStatus() {
        String json=published();
        if (json==null) return null;
        JSONObject status=status(json,BuildConfig.VERSION_CODE);
        return status==null?null:status.toString();
    }
    private static String published() {
        HttpURLConnection connection=null;
        try {
            connection=(HttpURLConnection)new URL(METADATA_URL).openConnection();
            connection.setInstanceFollowRedirects(false);connection.setConnectTimeout(3500);connection.setReadTimeout(3500);
            connection.setRequestProperty("Accept","application/json");connection.setUseCaches(false);
            if (connection.getResponseCode()!=200) return null;
            try (InputStream input=connection.getInputStream(); ByteArrayOutputStream data=new ByteArrayOutputStream()) {
                byte[] buffer=new byte[512]; int n;
                while ((n=input.read(buffer))!=-1) { if (data.size()+n>4096) return null; data.write(buffer,0,n); }
                return new String(data.toByteArray(),StandardCharsets.UTF_8);
            }
        } catch (Exception ignored) { return null; }
        finally { if (connection!=null) connection.disconnect(); }
    }
}
