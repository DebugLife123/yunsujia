package com.decoration.saas;

import com.alipay.api.AlipayApiException;
import com.alipay.api.DefaultAlipayClient;
import com.alipay.api.internal.util.AlipaySignature;
import com.alipay.api.request.AlipayTradePagePayRequest;
import com.alipay.api.request.AlipayTradeWapPayRequest;
import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.client.j2se.MatrixToImageWriter;
import com.google.zxing.qrcode.QRCodeWriter;
import com.wechat.pay.java.core.RSAPublicKeyConfig;
import com.wechat.pay.java.core.notification.NotificationParser;
import com.wechat.pay.java.core.notification.RequestParam;
import com.wechat.pay.java.service.payments.model.Transaction;
import com.wechat.pay.java.service.payments.nativepay.NativePayService;
import com.wechat.pay.java.service.payments.nativepay.model.Amount;
import com.wechat.pay.java.service.payments.nativepay.model.PrepayRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static com.decoration.saas.CreditRechargeService.PaymentChannel;

@Service
public class CreditPaymentGateway {
    private static final Logger log = LoggerFactory.getLogger(CreditPaymentGateway.class);
    private static final String ALIPAY_GATEWAY = "https://openapi.alipay.com/gateway.do";
    static final String CALLBACK_PATH = "/api/v1/credits/payment-notify";
    private final CreditPaymentSettings settings;
    private final ObjectMapper json;
    private final CreditRechargeService orders;

    public record Checkout(PaymentChannel channel, String qrImage, String paymentUrl) { }

    public CreditPaymentGateway(CreditPaymentSettings settings, ObjectMapper json, CreditRechargeService orders) {
        this.settings = settings;
        this.json = json;
        this.orders = orders;
    }

    public List<PaymentChannel> availableChannels() {
        var snapshot = settings.current();
        return Arrays.stream(PaymentChannel.values()).filter(snapshot::available).toList();
    }

    public Checkout start(UUID userId, UUID id, PaymentChannel channel, boolean mobile) {
        return startInternal(null, userId, id, channel, mobile);
    }

    public Checkout start(CreditRechargeService.Buyer buyer, UUID id, PaymentChannel channel, boolean mobile) {
        return startInternal(buyer, buyer.userId(), id, channel, mobile);
    }

    private Checkout startInternal(CreditRechargeService.Buyer buyer, UUID userId, UUID id,
                                   PaymentChannel channel, boolean mobile) {
        var current = settings.current();
        if (!current.available(channel)) throw new BusinessApiException(HttpStatus.SERVICE_UNAVAILABLE,
                "PAYMENT_CHANNEL_UNAVAILABLE", "该付款方式暂未开放");
        try {
            var attempt = buyer == null
                    ? orders.beginPayment(userId, id, channel, current.revision())
                    : orders.beginPayment(buyer, id, channel, current.revision());
            var snapshot = attempt.settingsRevision() == current.revision() ? current
                    : settings.at(attempt.settingsRevision()).filter(value -> value.configured(channel)).orElseThrow();
            return switch (channel) {
                case WECHAT -> new Checkout(channel, wechatQr(snapshot, attempt), null);
                case ALIPAY -> new Checkout(channel, null, alipayUrl(snapshot, attempt.order(), mobile));
            };
        } catch (BusinessApiException error) {
            throw error;
        } catch (Exception error) {
            log.warn("Could not start {} payment for order {} ({})", channel, id, error.getClass().getSimpleName());
            throw new BusinessApiException(HttpStatus.BAD_GATEWAY, "PAYMENT_START_FAILED", "暂时无法打开收银台，请稍后重试");
        }
    }

    public CreditRechargeService.Order reconcile(CreditRechargeService.Buyer buyer, UUID id, boolean cancel) {
        return cancel ? orders.cancelForBuyer(buyer, id) : orders.forBuyer(buyer, id);
    }

    private String wechatQr(CreditPaymentSettings.Snapshot settings, CreditRechargeService.PaymentAttempt attempt) throws Exception {
        var order = attempt.order();
        String code = attempt.wechatCode();
        if (code == null) {
            var request = new PrepayRequest();
            request.setAppid(settings.value("wechat.app-id"));
            request.setMchid(settings.value("wechat.merchant-id"));
            request.setOutTradeNo(merchantOrderNo(order.id()));
            request.setDescription("云速佳积分充值");
            request.setNotifyUrl(callbackUrl(settings, "/wechat"));
            var amount = new Amount();
            amount.setTotal(order.amountCents());
            amount.setCurrency("CNY");
            request.setAmount(amount);
            code = new NativePayService.Builder().config(wechatConfig(settings)).build().prepay(request).getCodeUrl();
            if (code == null || !code.startsWith("weixin://wxpay/")) throw invalidNotification();
            orders.rememberWechatCode(order.id(), code);
        }
        var matrix = new QRCodeWriter().encode(code, BarcodeFormat.QR_CODE, 250, 250);
        var output = new ByteArrayOutputStream();
        MatrixToImageWriter.writeToStream(matrix, "PNG", output);
        return "data:image/png;base64," + java.util.Base64.getEncoder().encodeToString(output.toByteArray());
    }

    private String alipayUrl(CreditPaymentSettings.Snapshot settings, CreditRechargeService.Order order, boolean mobile) throws Exception {
        var client = new DefaultAlipayClient(ALIPAY_GATEWAY, settings.value("alipay.app-id"), settings.value("alipay.private-key"),
                "json", "UTF-8", settings.value("alipay.public-key"), "RSA2");
        var content = json.writeValueAsString(Map.of(
                "out_trade_no", merchantOrderNo(order.id()),
                "total_amount", BigDecimal.valueOf(order.amountCents(), 2).toPlainString(),
                "subject", CreditRechargeService.orderSubject(order),
                "product_code", mobile ? "QUICK_WAP_WAY" : "FAST_INSTANT_TRADE_PAY"));
        String returnUrl = "SUBSCRIPTION".equals(order.orderKind())
                ? settings.value("callback-base-url").replaceAll("/+$", "") + "/subscription"
                : settings.value("return-url");
        String url;
        if (mobile) {
            var request = new AlipayTradeWapPayRequest();
            request.setNotifyUrl(callbackUrl(settings, "/alipay"));
            request.setReturnUrl(returnUrl);
            request.setBizContent(content);
            url = client.pageExecute(request, "GET").getBody();
        } else {
            var request = new AlipayTradePagePayRequest();
            request.setNotifyUrl(callbackUrl(settings, "/alipay"));
            request.setReturnUrl(returnUrl);
            request.setBizContent(content);
            url = client.pageExecute(request, "GET").getBody();
        }
        if (url == null || !url.startsWith(ALIPAY_GATEWAY + "?")) throw invalidNotification();
        return url;
    }

    public void acceptWechat(long revision, RequestParam request) {
        var snapshot = settings.at(revision).filter(value -> value.configured(PaymentChannel.WECHAT))
                .orElseThrow(CreditPaymentGateway::invalidNotification);
        Transaction payment = new NotificationParser(wechatConfig(snapshot)).parse(request, Transaction.class);
        if (payment.getTradeState() != Transaction.TradeStateEnum.SUCCESS
                || payment.getTradeType() != Transaction.TradeTypeEnum.NATIVE
                || !snapshot.value("wechat.app-id").equals(payment.getAppid())
                || !snapshot.value("wechat.merchant-id").equals(payment.getMchid())
                || payment.getAmount() == null || !"CNY".equals(payment.getAmount().getCurrency())
                || payment.getAmount().getTotal() == null) throw invalidNotification();
        orders.confirmOnlinePayment(orderId(payment.getOutTradeNo()), PaymentChannel.WECHAT, revision,
                payment.getAmount().getTotal(), payment.getTransactionId());
    }

    public void acceptAlipay(long revision, Map<String, String> parameters) throws AlipayApiException {
        var snapshot = settings.at(revision).filter(value -> value.configured(PaymentChannel.ALIPAY))
                .orElseThrow(CreditPaymentGateway::invalidNotification);
        if (!"RSA2".equals(parameters.get("sign_type"))
                || !AlipaySignature.rsaCheckV1(parameters, snapshot.value("alipay.public-key"), "UTF-8", "RSA2")
                || !snapshot.value("alipay.app-id").equals(parameters.get("app_id"))
                || !snapshot.value("alipay.seller-id").equals(parameters.get("seller_id"))) throw invalidNotification();
        String status = parameters.get("trade_status");
        if (!"TRADE_SUCCESS".equals(status) && !"TRADE_FINISHED".equals(status)) return;
        int cents = new BigDecimal(parameters.get("total_amount")).movePointRight(2).intValueExact();
        orders.confirmOnlinePayment(orderId(parameters.get("out_trade_no")), PaymentChannel.ALIPAY, revision,
                cents, parameters.get("trade_no"));
    }

    private RSAPublicKeyConfig wechatConfig(CreditPaymentSettings.Snapshot settings) {
        return new RSAPublicKeyConfig.Builder()
                .merchantId(settings.value("wechat.merchant-id"))
                .merchantSerialNumber(settings.value("wechat.merchant-serial"))
                .privateKey("-----BEGIN PRIVATE KEY-----\n" + settings.value("wechat.private-key") + "\n-----END PRIVATE KEY-----")
                .publicKeyId(settings.value("wechat.public-key-id"))
                .publicKey("-----BEGIN PUBLIC KEY-----\n" + settings.value("wechat.public-key") + "\n-----END PUBLIC KEY-----")
                .apiV3Key(settings.value("wechat.api-v3-key"))
                .build();
    }

    private String callbackUrl(CreditPaymentSettings.Snapshot settings, String suffix) {
        String version = settings.revision() == 0 ? "" : "/" + settings.revision();
        return settings.value("callback-base-url").replaceAll("/+$", "") + CALLBACK_PATH + suffix + version;
    }

    private static String merchantOrderNo(UUID id) { return id.toString().replace("-", ""); }
    private static UUID orderId(String value) {
        if (value == null || !value.matches("[0-9a-fA-F]{32}")) throw invalidNotification();
        return UUID.fromString(value.replaceFirst("(.{8})(.{4})(.{4})(.{4})(.{12})", "$1-$2-$3-$4-$5"));
    }

    private static IllegalArgumentException invalidNotification() {
        return new IllegalArgumentException("Invalid payment payload");
    }
}
