package il.haruzim.manager;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

final class NativeReleaseUpdate {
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
    static String check() {
        HttpURLConnection connection=null;
        try {
            connection=(HttpURLConnection)new URL("https://haruzim-store.pages.dev/manager/android-shell.json").openConnection();
            connection.setInstanceFollowRedirects(false);connection.setConnectTimeout(3500);connection.setReadTimeout(3500);
            connection.setRequestProperty("Accept","application/json");connection.setUseCaches(false);
            if (connection.getResponseCode()!=200) return null;
            try (InputStream input=connection.getInputStream(); ByteArrayOutputStream data=new ByteArrayOutputStream()) {
                byte[] buffer=new byte[512]; int n;
                while ((n=input.read(buffer))!=-1) { if (data.size()+n>4096) return null; data.write(buffer,0,n); }
                return validatedUrl(new String(data.toByteArray(),StandardCharsets.UTF_8),BuildConfig.VERSION_CODE);
            }
        } catch (Exception ignored) { return null; }
        finally { if (connection!=null) connection.disconnect(); }
    }
}
