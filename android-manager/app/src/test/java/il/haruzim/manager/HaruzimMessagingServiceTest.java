package il.haruzim.manager;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.NotificationManager;
import android.content.Intent;
import android.service.notification.StatusBarNotification;
import com.google.firebase.messaging.RemoteMessage;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class HaruzimMessagingServiceTest {
    private static final String ORDER_ID = "012345678901234567890123";
    private static final String AUDIENCE = "89a2cc9f-ad38-448b-9f99-bf0b1348d9f7";
    private HaruzimMessagingService service;
    private NotificationManager notifications;

    @Before public void setup() {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions("android.permission.POST_NOTIFICATIONS");
        service = Robolectric.setupService(HaruzimMessagingService.class);
        notifications = service.getSystemService(NotificationManager.class);
        shadowOf(notifications).setNotificationsEnabled(true);
    }
    private void receive(String type, String audience, String order) {
        RemoteMessage.Builder message = new RemoteMessage.Builder("synthetic-fcm-delivery")
            .addData("type",type).addData("audience",audience);
        if (order != null) message.addData("orderId",order);
        service.onMessageReceived(message.build());
    }
    @Test public void androidPostsFromHaruzimAndTapTargetsTheOrderInTheApp() {
        HaruzimMessagingService.bind(service,AUDIENCE);
        receive("order",AUDIENCE,ORDER_ID);
        StatusBarNotification[] posted=notifications.getActiveNotifications();
        assertEquals(1,posted.length);
        assertEquals(service.getPackageName(),posted[0].getPackageName());
        assertEquals("התקבלה הזמנה חדשה",posted[0].getNotification().extras.getString("android.title"));
        assertEquals(HaruzimMessagingService.CHANNEL,posted[0].getNotification().getChannelId());
        Intent click=shadowOf(posted[0].getNotification().contentIntent).getSavedIntent();
        assertEquals(MainActivity.class.getName(),click.getComponent().getClassName());
        assertEquals(ORDER_ID,click.getStringExtra(HaruzimMessagingService.ORDER));
        HaruzimMessagingService.bind(service,"");
        assertEquals(0,notifications.getActiveNotifications().length);
    }
    @Test public void groupsLiveOrdersWithoutDiscardingTheirIndividualLinks() {
        HaruzimMessagingService.bind(service,AUDIENCE);
        String second="999999999999999999999999";
        receive("order",AUDIENCE,ORDER_ID);
        receive("order",AUDIENCE,second);
        StatusBarNotification[] posted=notifications.getActiveNotifications();
        assertEquals(3,posted.length);
        StatusBarNotification summary=java.util.Arrays.stream(posted).filter(n->"orders-summary".equals(n.getTag())).findFirst().get();
        assertTrue(shadowOf(summary.getNotification().contentIntent).getSavedIntent().getBooleanExtra(HaruzimMessagingService.OPEN_ORDERS,false));
        assertTrue(java.util.Arrays.stream(posted).anyMatch(n->("order:"+second).equals(n.getTag())));
        HaruzimMessagingService.readOrder(service,ORDER_ID);
        assertEquals(1,notifications.getActiveNotifications().length);
        assertEquals("order:"+second,notifications.getActiveNotifications()[0].getTag());
    }
    @Test public void refusesWrongSessionAndMalformedOrderAndRespectsSystemSetting() {
        HaruzimMessagingService.bind(service,AUDIENCE);
        receive("test","other-session",null);
        receive("order",AUDIENCE,"not-an-order");
        shadowOf(notifications).setNotificationsEnabled(false);
        receive("test",AUDIENCE,null);
        assertEquals(0,notifications.getActiveNotifications().length);
    }
}
