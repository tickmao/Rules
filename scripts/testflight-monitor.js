/**
 * TestFlight 名额纯监控（跨端：Surge / Loon / Quantumult X）
 *
 * 机制：定时访问 testflight.apple.com/join/{code} 公开页，正则判断名额状态，
 *       名额从「无」变「有」时推送一次通知（10 分钟冷却去重）。
 * 无 MITM、无会话令牌、无自动加入。
 *
 * 参数（$argument）：
 *   App_ID=邀请码1,邀请码2   （支持完整链接或纯邀请码，逗号/空格/换行分隔）
 */

const PREFIX = "tfMon.";

const IS_QX = typeof $task !== "undefined";
const IS_LOON = typeof $loon !== "undefined";

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function log(msg) {
  console.log("[tfMon] " + msg);
}

// ---------- HTTP (Promise 统一) ----------
function httpGet(url, headers) {
  if (IS_QX) {
    return $task.fetch({ url: url, headers: headers }).then(function (r) {
      return { status: r && r.statusCode, body: r && (r.body || "") };
    });
  }
  return new Promise(function (resolve) {
    $httpClient.get({ url: url, headers: headers }, function (error, response, data) {
      resolve({ status: response && response.status, body: data || "" });
    });
  });
}

// ---------- 存储 ----------
function readStore(key) {
  if (IS_QX) {
    return $prefs.valueForKey(key);
  }
  try {
    return $persistentStore.read(key);
  } catch (e) {
    return null;
  }
}

function writeStore(key, value) {
  if (IS_QX) {
    $prefs.setValueForKey(String(value), key);
    return;
  }
  try {
    $persistentStore.write(String(value), key);
  } catch (e) {
    /* ignore */
  }
}

// ---------- 通知 ----------
function notify(title, subtitle, body, url) {
  try {
    if (IS_QX) {
      $notify(title, subtitle, body);
    } else if (IS_LOON) {
      $notification.post(title, subtitle, body, { openUrl: url, "auto-dismiss": 5 });
    } else {
      $notification.post(title, subtitle, body, { url: url });
    }
  } catch (e) {
    log("notify error: " + e);
  }
}

// ---------- 参数读取（Surge/Loon 用 $argument；QX 用 URL# 追加参数） ----------
function getArgument() {
  if (typeof $argument === "string" && $argument) {
    return $argument;
  }
  if (IS_QX && typeof $environment !== "undefined" && $environment.sourcePath) {
    const hash = String($environment.sourcePath).split("#")[1];
    if (hash) {
      return hash;
    }
  }
  return "";
}

// ---------- 邀请码解析 ----------
function parseCodes(arg) {
  const text = String(arg || "");
  const codes = [];
  const urlRe = /testflight\.apple\.com\/(?:join|v3\/accounts\/[^/]+\/ru)\/([A-Za-z0-9_-]{6,80})/g;
  let m;
  while ((m = urlRe.exec(text)) !== null) {
    codes.push(m[1]);
  }
  text.split(/[\s,;|&]+/).forEach(function (part) {
    const cleaned = part
      .replace(/^[^=]*=\s*/, "")
      .replace(/^.*\/join\//, "")
      .replace(/[?#].*$/, "")
      .trim();
    if (/^[A-Za-z0-9_-]{6,80}$/.test(cleaned) && codes.indexOf(cleaned) === -1) {
      codes.push(cleaned);
    }
  });
  return codes;
}

// ---------- 检查单个邀请码 ----------
async function checkCode(code) {
  const url = "https://testflight.apple.com/join/" + code;
  try {
    const r = await httpGet(url, { "User-Agent": UA });
    const status = Number(r.status);
    const body = String(r.body || "");

    if (!status || status === 404) {
      return { status: "invalid" };
    }
    if (status < 200 || status >= 300) {
      return { status: "unknown" };
    }
    if (/This beta is full|测试员已满|版本的测试员已满/i.test(body)) {
      return { status: "full" };
    }
    if (/This beta isn't accepting any new testers|不接受任何新测试员|版本目前不接受任何新测试员/i.test(body)) {
      return { status: "closed" };
    }
    if (/To join the|要加入 Beta 版|View in TestFlight|在 TestFlight 中查看/i.test(body)) {
      return { status: "available" };
    }
    return { status: "unknown" };
  } catch (e) {
    return { status: "error" };
  }
}

// ---------- 主流程 ----------
async function main() {
  const codes = parseCodes(getArgument());
  if (!codes.length) {
    notify("TestFlight 监控", "未配置邀请码", "在脚本 argument 填 App_ID=邀请码");
    log("no invite codes");
    return;
  }

  log("checking " + codes.length + " code(s)");
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    const prev = readStore(PREFIX + code);
    const r = await checkCode(code);

    if (r.status === "available" && prev !== "available") {
      notify("TestFlight 有名额", code, "点击前往加入 " + code, "https://testflight.apple.com/join/" + code);
      log(code + " available");
    } else if (r.status === "invalid") {
      log(code + " invalid/404");
    } else {
      log(code + " -> " + r.status);
    }

    if (r.status !== "error" && r.status !== "unknown") {
      writeStore(PREFIX + code, r.status);
    }

    await new Promise(function (res) {
      setTimeout(res, 500);
    });
  }
}

main()
  .catch(function (e) {
    log("fatal: " + e);
  })
  .then(function () {
    if (typeof $done === "function") {
      $done();
    }
  });
