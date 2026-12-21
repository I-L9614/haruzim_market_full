package il.haruzim.manager;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.google.firebase.messaging.FirebaseMessaging;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONObject;

public final class QaActivity extends Activity {
    private static final String DEMO_ORDER="000000000000000000000042";
    private TextView status;
    private Button test;
    @Override public void onCreate(Bundle state) { super.onCreate(state); show(getIntent()); }
    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); setIntent(intent); show(intent); }
    private void show(Intent intent) {
        boolean fromNotification=intent!=null&&DEMO_ORDER.equals(intent.getStringExtra(HaruzimMessagingService.ORDER));
        LinearLayout page=new LinearLayout(this);
        page.setLayoutDirection(LinearLayout.LAYOUT_DIRECTION_RTL); page.setOrientation(LinearLayout.VERTICAL);
        page.setBackgroundColor(Color.rgb(19,33,27)); int padding=Math.round(20*getResources().getDisplayMetrics().density);
        ViewCompat.setOnApplyWindowInsetsListener(page,(view,window)->{
            Insets b=window.getInsets(WindowInsetsCompat.Type.systemBars()|WindowInsetsCompat.Type.displayCutout());
            page.setPadding(padding+b.left,padding+b.top,padding+b.right,padding+b.bottom);return window;
        });
        page.setPadding(padding,padding,padding,padding);
        heading(page,fromNotification?"הזמנת בדיקה 42":"בדיקת התראות פרטית",28);
        heading(page,fromNotification?"הגעת להזמנת הדוגמה דרך ההתראה של ניהול חרוזים. לא נוצרה הזמנה בחנות."
            :"הבדיקה שולחת הזמנת דוגמה למכשיר הזה בלבד. היא לא משנה את החנות ולא שולחת דבר לצוות.",18);
        if (!fromNotification) {
            test=new Button(this);test.setText("שליחת הזמנת בדיקה בעוד 13 שניות");page.addView(test);
            test.setOnClickListener(v->{
                if (Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},311);
                else schedule();
            });
        }
        status=heading(page,"",18);
        Button normal=new Button(this);normal.setText("חזרה לניהול הרגיל");page.addView(normal);
        normal.setOnClickListener(v->{
            HaruzimMessagingService.bindQa(this,"");
            startActivity(new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP));
            finish();
        });
        setContentView(page);
    }
    private TextView heading(LinearLayout parent,String text,int size) {
        TextView view=new TextView(this);view.setGravity(Gravity.START);view.setTextColor(Color.WHITE);
        view.setText(text);view.setTextSize(size);view.setPadding(0,8,0,16);parent.addView(view);return view;
    }
    @Override public void onRequestPermissionsResult(int code,String[] p,int[] grants) {
        super.onRequestPermissionsResult(code,p,grants);
        if (code==311 && grants.length>0 && grants[0]==PackageManager.PERMISSION_GRANTED) schedule();
        else if (code==311) status.setText("כדי לבדוק, יש לאפשר התראות ל'ניהול חרוזים' בהגדרות Android.");
    }
    private void schedule() {
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            status.setText("כדי לבדוק, יש לאפשר התראות ל'ניהול חרוזים' בהגדרות Android.");return;
        }
        test.setEnabled(false);status.setText("מחבר את הטלפון לבדיקה…");
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(this,task->{
            if (!task.isSuccessful()) { update("לא היה אפשר להתחבר לשירות ההתראות. בדקו חיבור ונסו שוב.");return; }
            final String audience=UUID.randomUUID().toString(), token=task.getResult();
            new Thread(()->{
                String text;
                HttpURLConnection connection=null;
                try {
                    connection=(HttpURLConnection)new URL(BuildConfig.QA_URL+"/test").openConnection();
                    connection.setInstanceFollowRedirects(false);connection.setRequestMethod("POST");connection.setDoOutput(true);
                    connection.setConnectTimeout(7000);connection.setReadTimeout(7000);
                    connection.setRequestProperty("Authorization","Bearer "+BuildConfig.QA_TOKEN);
                    connection.setRequestProperty("Content-Type","application/json");
                    byte[] payload=new JSONObject().put("token",token).put("audience",audience).toString().getBytes(StandardCharsets.UTF_8);
                    try (java.io.OutputStream stream=connection.getOutputStream()) {stream.write(payload);}
                    int result=connection.getResponseCode();
                    if(result==200) HaruzimMessagingService.bindQa(this,audience);
                    text=result==200?"הבדיקה מתוזמנת. עבור עכשיו למסך הבית והמתן להתראה. אל תבצע עצירה כפויה."
                        :result==429?"בדיקה כבר בתהליך. המתן דקה לפני ניסיון נוסף."
                        :result==404?"חלון הבדיקה הפרטית הסתיים. אפשר לחזור לניהול הרגיל."
                        :"לא הצלחנו לתזמן את הבדיקה. נסו שוב.";
                } catch (Exception e) {text="אין חיבור לבדיקה כרגע. בדקו את האינטרנט ונסו שוב.";}
                finally {if (connection!=null) connection.disconnect();}
                final String message=text; runOnUiThread(()->update(message));
            }).start();
        });
    }
    private void update(String text) { if (!isFinishing()) {status.setText(text); if (test!=null)test.setEnabled(true);} }
}
