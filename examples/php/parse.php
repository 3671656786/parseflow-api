<?php
/**
 * PHP 8.0+ 示例（已在 PHP 8.3.38 验证）
 * 完整接口地址（域名 + 路径）：POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse
 * 用法：API_KEY=apk_xxx php examples/php/parse.php "https://www.bilibili.com/video/BV..."
 */
declare(strict_types=1);

$baseUrl = getenv('API_BASE_URL') ?: 'https://api.xiaoxiaoqi.xyz';
$apiKey = getenv('API_KEY') ?: 'YOUR_API_KEY';
$text = $argv[1] ?? '粘贴分享链接或含链接文本';

$ch = curl_init($baseUrl . '/api/v1/media/parse');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        'Content-Type: application/json; charset=utf-8',
        'Authorization: Bearer ' . $apiKey,
    ],
    CURLOPT_POSTFIELDS => json_encode(['text' => $text], JSON_UNESCAPED_UNICODE),
    CURLOPT_TIMEOUT => 45,
    CURLOPT_SSL_VERIFYPEER => true,
]);
$body = curl_exec($ch);
$error = curl_error($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($body === false) {
    fwrite(STDERR, "请求失败：{$error}\n");
    exit(1);
}

$json = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
if ($status < 200 || $status >= 300) {
    fwrite(STDERR, sprintf("解析失败 [HTTP %d / code %d]：%s\n", $status, $json['code'] ?? -1, $json['message'] ?? '未知错误'));
    exit(1);
}

$data = $json['data'];
echo '平台：', $data['platformName'] ?? '未知', PHP_EOL;
echo '标题：', $data['title'] ?? '', PHP_EOL;
echo '作者：', $data['author'] ?? '', PHP_EOL;
echo '封面：', $data['cover'] ?? '', PHP_EOL;
echo '视频：', $data['videoUrl'] ?? '（无）', PHP_EOL;
echo '视频大小：', isset($data['videoSizeMb']) ? $data['videoSizeMb'] . ' MB' : '未知', PHP_EOL;
echo '图集：', count($data['images'] ?? []), ' 张', PHP_EOL;
echo '本次消耗积分：', $json['meta']['creditsCost'] ?? 0, ' | 账号剩余积分：', $json['meta']['creditsRemaining'] ?? '—', PHP_EOL;
echo '耗时：', $json['meta']['elapsedMs'] ?? 0, ' ms', PHP_EOL;
echo '下载请求头：', json_encode($data['downloadHeaders'] ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), PHP_EOL;
echo '提示：部分平台 CDN 有防盗链，浏览器直开可能 403；可用 examples/nodejs/local-player-proxy.mjs 本地播放。', PHP_EOL;
