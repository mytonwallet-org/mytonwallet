package org.mytonwallet.app;

import android.net.Uri;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import java.util.Arrays;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import io.mywallet.app_air.uiagent.agentV2.AgentActionNavigationKt;
import io.mywallet.app_air.walletbasecontext.WalletBaseContextKt;
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder;
import io.mywallet.app_air.walletcore.deeplink.Deeplink;
import io.mywallet.app_air.walletcore.deeplink.DeeplinkParser;
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ResolvedAction;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
public class AgentActionNavigationTest {
  // `DeeplinkParser` parses app links only under `APP_SCHEME`, which differs from `mtw` outside
  // My Wallet
  private String appUrl;

  @Before
  public void setup() {
    ApplicationContextHolder.INSTANCE.update(
      InstrumentationRegistry.getInstrumentation().getTargetContext()
    );
    appUrl = WalletBaseContextKt.getAPP_SCHEME() + "://";
  }

  @Test
  public void preservesPartialSwapWithoutInventingAmount() {
    for (String source : new String[]{null, "ton:native"}) {
      AgentV2ResolvedAction.OpenSwap action = new AgentV2ResolvedAction.OpenSwap(
        source, "tron:native", null, null
      );
      Uri uri = Uri.parse(AgentActionNavigationKt.buildAgentActionUrl(action));
      Deeplink.Swap deeplink = (Deeplink.Swap) DeeplinkParser.Companion.parse(uri);
      assertEquals(source, deeplink.getFrom());
      assertEquals("tron:native", deeplink.getTo());
      assertNull(deeplink.getAmountIn());
      assertNull(deeplink.getAmountOut());
      assertNull(uri.getQueryParameter("amountIn"));
      assertNull(uri.getQueryParameter("amountOut"));
    }
  }

  @Test
  public void rejectsMalformedPartialSwapPrefills() {
    for (String[] fields : new String[][]{
      {"", "tron:native", null, null},
      {null, " ", null, null},
      {"ton:native", "tron:native", "", "source"},
      {"ton:native", "tron:native", "NaN", "source"},
      {"ton:native", "tron:native", "Infinity", "source"},
      {"ton:native", "tron:native", "0", "source"},
      {"ton:native", "tron:native", "-1", "source"},
      {"ton:native", "tron:native", "1", null},
      {"ton:native", "tron:native", null, "source"},
      {null, "tron:native", "1", "source"},
      {"ton:native", null, "1", "destination"}
    }) {
      assertNull(Arrays.toString(fields), AgentActionNavigationKt.buildAgentActionUrl(
        new AgentV2ResolvedAction.OpenSwap(fields[0], fields[1], fields[2], fields[3])
      ));
    }
  }

  @Test
  public void preservesSwapAmountSideThroughNativeNavigation() {
    for (String side : new String[]{"source", "destination"}) {
      AgentV2ResolvedAction.OpenSwap action = new AgentV2ResolvedAction.OpenSwap(
        "ton:native", "solana:native", "1.25", side
      );
      Deeplink.Swap deeplink = (Deeplink.Swap) DeeplinkParser.Companion.parse(
        Uri.parse(AgentActionNavigationKt.buildAgentActionUrl(action))
      );
      assertEquals("ton:native", deeplink.getFrom());
      assertEquals("solana:native", deeplink.getTo());
      if ("source".equals(side)) {
        assertEquals(1.25, deeplink.getAmountIn(), 0);
        assertNull(deeplink.getAmountOut());
      } else {
        assertNull(deeplink.getAmountIn());
        assertEquals(1.25, deeplink.getAmountOut(), 0);
      }
    }
    assertNull(AgentActionNavigationKt.buildAgentActionUrl(
      new AgentV2ResolvedAction.OpenSwap("ton:native", "solana:native", "1", "unknown")
    ));
  }

  @Test
  public void preservesStakeTokenAndAmountThroughNativeNavigation() {
    AgentV2ResolvedAction.OpenStaking.StakeAmount[] amounts = {
      new AgentV2ResolvedAction.OpenStaking.StakeAmount("exact", "1.123456789"),
      new AgentV2ResolvedAction.OpenStaking.StakeAmount("all", null),
      null
    };
    for (AgentV2ResolvedAction.OpenStaking.StakeAmount amount : amounts) {
      AgentV2ResolvedAction.OpenStaking action = new AgentV2ResolvedAction.OpenStaking(
        "liquid", "ton:native", amount
      );
      Uri uri = Uri.parse(AgentActionNavigationKt.buildAgentActionUrl(action));
      assertEquals("ton:native", uri.getQueryParameter("asset"));
      Deeplink.Stake deeplink = (Deeplink.Stake) DeeplinkParser.Companion.parse(uri);
      assertEquals("ton:native", deeplink.getTokenId());
      String expectedAmount = amount == null ? null :
        "all".equals(amount.getKind()) ? "all" : amount.getValue();
      assertEquals(expectedAmount, deeplink.getAmount());
    }
    for (String parameter : new String[]{"asset", "token"}) {
      for (String amount : new String[]{"10", "all"}) {
        Deeplink.Stake deeplink = (Deeplink.Stake) DeeplinkParser.Companion.parse(
          Uri.parse(appUrl + "stake?product=liquid&" + parameter + "=ton%3Anative&amount=" + amount)
        );
        assertEquals("ton:native", deeplink.getTokenId());
        assertEquals(amount, deeplink.getAmount());
      }
    }
    Deeplink.Stake bareDeeplink = (Deeplink.Stake) DeeplinkParser.Companion.parse(
      Uri.parse(appUrl + "stake")
    );
    assertNull(bareDeeplink.getTokenId());
    assertNull(bareDeeplink.getAmount());
  }

  @Test
  public void asksSendForTheMaximumOnlyWhenTheAgentDoes() {
    String url = "mtw://send/ton:UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ"
      + "?token=ton%3Anative";
    Uri maxUri = Uri.parse(AgentActionNavigationKt.buildAgentActionUrl(
      new AgentV2ResolvedAction.SendForm(url, true)
    ));
    Deeplink.Send deeplink = (Deeplink.Send) DeeplinkParser.Companion.parse(maxUri);
    assertEquals("all", deeplink.getAmount());
    assertEquals("ton:native", deeplink.getTokenId());
    String exactUrl = AgentActionNavigationKt.buildAgentActionUrl(
      new AgentV2ResolvedAction.SendForm(url, false)
    );
    Deeplink.Send exactDeeplink = (Deeplink.Send) DeeplinkParser.Companion.parse(
      Uri.parse(exactUrl)
    );
    assertNull(exactDeeplink.getAmount());
    assertEquals("ton:native", exactDeeplink.getTokenId());
  }

  @Test
  public void rebuildsAgentSendLinksUnderTheAppScheme() {
    String path = "send/ton:UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ"
      + "?token=ton%3Anative&text=a%20b";
    assertEquals(appUrl + path, AgentActionNavigationKt.buildAgentActionUrl(
      new AgentV2ResolvedAction.SendForm("mtw://" + path, false)
    ));
    String bareUrl = AgentActionNavigationKt.buildAgentActionUrl(
      new AgentV2ResolvedAction.SendForm("mtw://send", false)
    );
    assertEquals(appUrl + "send", bareUrl);
    assertTrue(DeeplinkParser.Companion.parse(Uri.parse(bareUrl)) instanceof Deeplink.Send);
  }

  @Test
  public void rejectsStakePrefillsWithoutValidAmountOrToken() {
    char[] oversizedCharacters = new char[129];
    Arrays.fill(oversizedCharacters, '1');
    String oversizedValue = new String(oversizedCharacters);
    for (String query : new String[]{
      "amount=1",
      "token=&amount=1",
      "token=ton%3Anative&amount=0",
      "token=ton%3Anative&amount=1e9",
      "asset=ton%3Anative&token=other&amount=1",
      "asset=ton%3Anative&amount=0",
      "token=ton%3Anative&amount=" + oversizedValue,
      "token=" + oversizedValue + "&amount=1"
    }) {
      assertNull(query, DeeplinkParser.Companion.parse(Uri.parse(appUrl + "stake?" + query)));
    }
  }

  @Test
  public void rejectsAmbiguousOrInvalidSwapDestinationAmounts() {
    for (String query : new String[]{
      "amountOut=NaN",
      "amountOut=Infinity",
      "amountOut=-1",
      "amountIn=1&amountOut=2"
    }) {
      assertNull(query, DeeplinkParser.Companion.parse(Uri.parse(appUrl + "swap?" + query)));
    }
  }
}
