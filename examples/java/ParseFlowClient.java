/**
 * ParseFlow API · Java 11+ 示例（零第三方依赖，仅 JDK 标准库）
 * 完整接口地址（域名 + 路径）：POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse
 *
 * 编译运行：
 *   API_BASE_URL=https://api.xiaoxiaoqi.xyz API_KEY=apk_xxx javac ParseFlowClient.java
 *   API_BASE_URL=https://api.xiaoxiaoqi.xyz API_KEY=apk_xxx java ParseFlowClient "粘贴任意链接或含链接文本"
 *
 * 说明：
 * - 仅以 HTTP 状态码判断成败（200-299 成功），响应不含 ok 字段；code=0 表示业务成功。
 * - meta.creditsCost 为本次消耗积分，meta.creditsRemaining 为剩余可用积分，失败不扣费。
 * - 命中缓存时 meta.cached=true，按实时价 5% 扣费；折扣与用户组不叠加，取更优。
 * - 直链防盗链按 data.downloadHeaders 在客户端下载；服务端不代理文件本体。
 */
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class ParseFlowClient {
    private static final String DEFAULT_BASE = "https://api.xiaoxiaoqi.xyz";
    private static final String PATH = "/api/v1/media/parse";

    public static void main(String[] args) {
        // 强制 UTF-8 输出，避免 Windows 控制台中文乱码
        System.setOut(new java.io.PrintStream(System.out, true, StandardCharsets.UTF_8));
        System.setErr(new java.io.PrintStream(System.err, true, StandardCharsets.UTF_8));
        String base = env("API_BASE_URL", DEFAULT_BASE).replaceAll("/+$", "");
        String apiKey = env("API_KEY", "YOUR_API_KEY");
        String text = args.length > 0 ? args[0]
            : "7.22 复制打开抖音，看看【示例】https://www.bilibili.com/video/BV1xx411c7mD 复制此链接";

        String endpoint = base + PATH;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(endpoint).openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("Authorization", "Bearer " + apiKey);
            conn.setDoOutput(true);

            String body = "{\"text\":" + jsonString(text) + "}";
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.getBytes(StandardCharsets.UTF_8));
            }

            int status = conn.getResponseCode();
            String raw = readAll(status >= 400 ? conn.getErrorStream() : conn.getInputStream());
            System.out.println("HTTP " + status + " | " + endpoint);
            if (status < 200 || status >= 300) {
                System.err.println("解析失败：" + pick(raw, "message"));
                return;
            }

            System.out.println("平台：" + pick(raw, "platformName") + "（引擎：" + pick(raw, "source") + "）");
            System.out.println("标题：" + pick(raw, "title"));
            System.out.println("作者：" + pick(raw, "author"));
            System.out.println("视频：" + pick(raw, "videoUrl"));
            System.out.println("本次消耗积分：" + pick(raw, "creditsCost") + " | 剩余：" + pick(raw, "creditsRemaining"));
            System.out.println("命中缓存：" + pick(raw, "cached") + " | 原价：" + pick(raw, "originalCost"));
        } catch (Exception e) {
            System.err.println("请求异常：" + e.getMessage());
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String env(String key, String fallback) {
        String v = System.getenv(key);
        return v == null || v.trim().isEmpty() ? fallback : v.trim();
    }

    private static String readAll(java.io.InputStream in) throws Exception {
        if (in == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
        }
        return sb.toString();
    }

    /** 简易 JSON 字段提取（零依赖；生产环境建议 Jackson / Gson） */
    private static String pick(String json, String field) {
        Matcher m = Pattern.compile("\"" + Pattern.quote(field) + "\"\\s*:\\s*(\"(?:\\\\.|[^\"])*\"|true|false|null|-?\\d+(?:\\.\\d+)?)").matcher(json);
        if (!m.find()) return "—";
        String v = m.group(1);
        if (v.startsWith("\"") && v.endsWith("\"")) {
            return v.substring(1, v.length() - 1).replace("\\n", "\n").replace("\\\"", "\"").replace("\\\\", "\\");
        }
        return v;
    }

    private static String jsonString(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"")
            .replace("\n", "\\n").replace("\r", "\\r") + "\"";
    }
}
