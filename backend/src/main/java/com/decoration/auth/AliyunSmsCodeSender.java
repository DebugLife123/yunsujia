package com.decoration.auth;

import com.aliyun.dysmsapi20170525.Client;
import com.aliyun.dysmsapi20170525.models.SendSmsRequest;
import com.aliyun.dysmsapi20170525.models.SendSmsResponse;
import com.aliyun.teaopenapi.models.Config;
import com.decoration.shared.api.BusinessApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

@Component
public class AliyunSmsCodeSender implements SmsCodeSender {
    private static final Logger log = LoggerFactory.getLogger(AliyunSmsCodeSender.class);

    private final String accessKeyId;
    private final String accessKeySecret;
    private final String signName;
    private final String templateCode;

    public AliyunSmsCodeSender(@Value("${app.sms.access-key-id:}") String accessKeyId,
                               @Value("${app.sms.access-key-secret:}") String accessKeySecret,
                               @Value("${app.sms.sign-name:}") String signName,
                               @Value("${app.sms.template-code:}") String templateCode) {
        this.accessKeyId = accessKeyId == null ? "" : accessKeyId.trim();
        this.accessKeySecret = accessKeySecret == null ? "" : accessKeySecret.trim();
        this.signName = signName == null ? "" : signName.trim();
        this.templateCode = templateCode == null ? "" : templateCode.trim();
    }

    @Override
    public String send(String phone, String code, int expireMinutes) {
        if (accessKeyId.isEmpty() || accessKeySecret.isEmpty() || signName.isEmpty() || templateCode.isEmpty()) {
            throw new BusinessApiException(HttpStatus.SERVICE_UNAVAILABLE, "SMS_NOT_CONFIGURED", "短信服务暂未配置，请联系平台管理员");
        }
        try {
            var config = new Config()
                    .setAccessKeyId(accessKeyId)
                    .setAccessKeySecret(accessKeySecret)
                    .setEndpoint("dysmsapi.aliyuncs.com");
            var client = new Client(config);
            var request = new SendSmsRequest()
                    .setPhoneNumbers(phone)
                    .setSignName(signName)
                    .setTemplateCode(templateCode)
                    .setTemplateParam("{\"code\":\"" + code + "\",\"time\":\"" + expireMinutes + "\"}");
            SendSmsResponse response = client.sendSms(request);
            var body = response == null ? null : response.getBody();
            if (body == null || !"OK".equals(body.getCode())) {
                log.warn("SMS provider rejected phone={} code={} message={}",
                        maskPhone(phone), body == null ? "null" : body.getCode(), body == null ? "" : body.getMessage());
                throw new BusinessApiException(HttpStatus.BAD_GATEWAY, "SMS_SEND_FAILED", "短信发送失败，请稍后重试");
            }
            return body.getBizId() == null || body.getBizId().isBlank() ? body.getRequestId() : body.getBizId();
        } catch (BusinessApiException error) {
            throw error;
        } catch (Exception error) {
            log.warn("SMS provider call failed phone={} error={}", maskPhone(phone), error.getClass().getSimpleName());
            throw new BusinessApiException(HttpStatus.BAD_GATEWAY, "SMS_SEND_FAILED", "短信发送失败，请稍后重试");
        }
    }

    private static String maskPhone(String phone) {
        if (phone == null || phone.length() < 7) return "***";
        return phone.substring(0, 3) + "****" + phone.substring(phone.length() - 4);
    }
}
