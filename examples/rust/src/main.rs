//! ParseFlow API · Rust 示例（reqwest blocking + serde_json）
//! 完整接口地址（域名 + 路径）：POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse
//!
//! 运行：
//!   API_BASE_URL=https://api.xiaoxiaoqi.xyz API_KEY=apk_xxx cargo run -- "粘贴任意链接或含链接文本"
//!
//! 说明：仅以 HTTP 状态码判断成败（200-299 成功），响应不含 ok 字段；
//! meta.creditsCost / creditsRemaining 为本次消耗与剩余积分，失败不扣费。

use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::env;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let base = env::var("API_BASE_URL")
        .unwrap_or_else(|_| "https://api.xiaoxiaoqi.xyz".to_string())
        .trim_end_matches('/')
        .to_string();
    let api_key = env::var("API_KEY").unwrap_or_else(|_| "YOUR_API_KEY".to_string());
    let text = env::args().nth(1).unwrap_or_else(|| {
        "7.22 复制打开抖音，看看【示例】https://www.bilibili.com/video/BV1xx411c7mD 复制此链接".to_string()
    });

    let endpoint = format!("{}/api/v1/media/parse", base);
    let client = Client::builder().timeout(std::time::Duration::from_secs(30)).build()?;
    let res = client
        .post(&endpoint)
        .header("Authorization", format!("Bearer {}", api_key))
        .json(&json!({ "text": text }))
        .send()?;

    let status = res.status();
    let body: Value = res.json()?;
    println!("HTTP {} · {}", status, endpoint);
    if !status.is_success() {
        eprintln!("解析失败：{}", body["message"].as_str().unwrap_or("unknown"));
        return Ok(());
    }

    let data = &body["data"];
    let meta = &body["meta"];
    println!("平台：{}（引擎：{}）", s(data, "platformName"), s(data, "source"));
    println!("标题：{}", s(data, "title"));
    println!("作者：{}", s(data, "author"));
    println!("视频：{}", s(data, "videoUrl"));
    println!("本次消耗积分：{} | 剩余：{}", s(meta, "creditsCost"), s(meta, "creditsRemaining"));
    println!("命中缓存：{} | 原价：{}", s(meta, "cached"), s(meta, "originalCost"));
    Ok(())
}

fn s(v: &Value, key: &str) -> String {
    match &v[key] {
        Value::String(x) => x.clone(),
        Value::Null => "—".to_string(),
        other => other.to_string(),
    }
}
