/** 提前打包：API 调用教程 + 示例 + 示例插件 → assets/parseflow-tutorials.zip */
import { buildTutorialZip } from '../src/tutorial-download.mjs';

const result = buildTutorialZip();
console.log(`[教程打包] ${result.count} 个文件，${(result.bytes / 1024).toFixed(1)} KB → ${result.file}`);
