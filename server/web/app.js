/*
 * Axon 触控板（基于 Kaia-Alenia/Axon 的网页客户端改造）
 * 保留 Axon 服务端协议：type = move / click / mousedown / mouseup / scroll / type / key / keycombo
 * 改造：手指手势（轻点左键、双指右键、自然滚动、长按拖拽、双指捏合缩放）、
 *       语音输入、横屏分栏、底部工具收起。
 */
(function () {
    "use strict";

    var $ = function (id) { return document.getElementById(id); };
    var socket = null;
    var connected = false;
    var reconnecting = false;

    var LONGPRESS_MS = 480;
    var LONGPRESS_TOL = 14;
    // 光标灵敏度：手指每移动 1px，光标移动多少 px（可调，存本地）
    var moveScale = parseFloat(localStorage.getItem("pr.speed") || "1.6");
    if (!(moveScale > 0)) { moveScale = 1.6; }

    var statusEl = $("status");
    var dotEl = $("dot");
    var pad = $("pad");
    var cursorDot = $("cursorDot");
    var typing = $("typing");

    /* ---------------- 连接 ---------------- */
    function setStatus(text, ok) {
        statusEl.textContent = text;
        dotEl.classList.toggle("on", !!ok);
    }

    function wsUrl() {
        var proto = window.location.protocol === "https:" ? "wss:" : "ws:";
        var token = new URLSearchParams(window.location.search).get("token") || "";
        return proto + "//" + window.location.host + "/ws" + (token ? "?token=" + token : "");
    }

    function connect() {
        try {
            socket = new WebSocket(wsUrl());
        } catch (e) {
            setTimeout(connect, 1500);
            return;
        }
        socket.onopen = function () {
            connected = true;
            reconnecting = false;
            setStatus("已连接", true);
            var link = $("link");
            if (link) { link.textContent = "WiFi"; link.classList.remove("down"); }
        };
        socket.onclose = function () {
            connected = false;
            setStatus("未连接", false);
            var link = $("link");
            if (link) { link.textContent = "断线"; link.classList.add("down"); }
            if (!reconnecting) {
                reconnecting = true;
                setTimeout(function () { reconnecting = false; connect(); }, 1200);
            }
        };
        socket.onerror = function () {
            try { socket.close(); } catch (e) { }
        };
    }

    function send(msg) {
        if (socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(msg));
        }
    }

    function vibrate(ms) {
        if (navigator.vibrate) { navigator.vibrate(ms); }
    }

    function flash(text) {
        var old = statusEl.textContent;
        statusEl.textContent = text;
        setTimeout(function () { statusEl.textContent = connected ? "已连接" : old; }, 1500);
    }

    /* ---------------- 移动 / 滚动泵 ---------------- */
    var moveAcc = { x: 0, y: 0 };
    var moveTimer = null;
    var scrollAcc = 0;

    function sendMove() {
        moveTimer = null;
        if (!gesture || (gesture.mode !== "move" && gesture.mode !== "drag")) { return; }
        var dx = Math.round(moveAcc.x);
        var dy = Math.round(moveAcc.y);
        moveAcc.x = 0; moveAcc.y = 0;
        if (dx || dy) { send({ type: "move", dx: dx, dy: dy }); }
    }

    function pumpMove(dx, dy) {
        moveAcc.x += dx;
        moveAcc.y += dy;
        if (!moveTimer) { moveTimer = setTimeout(sendMove, 16); }
    }

    // 每累计 10px 滚一格；Axon 服务端只取 dy 的符号
    function pumpScroll(pixelDy) {
        scrollAcc += pixelDy;
        if (Math.abs(scrollAcc) >= 10) {
            send({ type: "scroll", dy: scrollAcc > 0 ? 1 : -1 });
            scrollAcc = 0;
        }
    }

    /* ---------------- 手势 ---------------- */
    var pointers = new Map();
    var gesture = null;
    var two = null;

    function padPoint(e) {
        var r = pad.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    pad.addEventListener("pointerdown", function (e) {
        e.preventDefault();
        try { pad.setPointerCapture(e.pointerId); } catch (err) { }
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        var pt = padPoint(e);

        if (pointers.size === 1) {
            gesture = {
                mode: "move",
                startX: e.clientX, startY: e.clientY,
                lastX: e.clientX, lastY: e.clientY,
                t0: Date.now(), moved: 0, dragging: false,
                longPress: setTimeout(function () {
                    if (!gesture || gesture.mode !== "move" || gesture.dragging) { return; }
                    if (gesture.moved > LONGPRESS_TOL) { return; }
                    gesture.dragging = true;
                    gesture.mode = "drag";
                    pad.classList.add("dragging");
                    send({ type: "mousedown", button: "left" });
                    vibrate(12);
                }, LONGPRESS_MS)
            };
            cursorDot.style.left = pt.x + "px";
            cursorDot.style.top = pt.y + "px";
            cursorDot.classList.add("show");
        } else if (pointers.size === 2) {
            if (gesture) {
                clearTimeout(gesture.longPress);
                gesture.mode = "two";
            }
            var arr = Array.from(pointers.values());
            two = {
                t0: Date.now(),
                lastY: (arr[0].y + arr[1].y) / 2,
                lastDist: Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y),
                moved: 0
            };
            cursorDot.classList.remove("show");
        }
    });

    pad.addEventListener("pointermove", function (e) {
        if (!pointers.has(e.pointerId)) { return; }
        e.preventDefault();
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (pointers.size >= 2 && two && gesture && gesture.mode === "two") {
            var arr = Array.from(pointers.values());
            var cy = (arr[0].y + arr[1].y) / 2;
            var dist = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
            var dy = cy - two.lastY;
            var dDist = dist - two.lastDist;
            two.lastY = cy;
            two.lastDist = dist;
            two.moved += Math.abs(dy) + Math.abs(dDist);
            if (Math.abs(dy) > Math.abs(dDist) * 1.1 || Math.abs(dDist) < 10) {
                // 手指上滑（dy<0）=> dy:-1 => 服务端向下滚，和笔记本触控板一致
                pumpScroll(dy);
            } else if (Math.abs(dDist) > 20) {
                // 双指捏合 = Ctrl + / -（保留 Axon 的缩放手势）
                send({ type: "keycombo", modifier: "ctrl", key: dDist > 0 ? "+" : "-" });
                two.lastDist = dist;
            }
            return;
        }

        if (!gesture) { return; }
        if (gesture.mode === "move" || gesture.mode === "drag") {
            var dx = e.clientX - gesture.lastX;
            var dy2 = e.clientY - gesture.lastY;
            gesture.lastX = e.clientX;
            gesture.lastY = e.clientY;
            gesture.moved += Math.abs(dx) + Math.abs(dy2);
            var pt = padPoint(e);
            cursorDot.style.left = pt.x + "px";
            cursorDot.style.top = pt.y + "px";
            if (!gesture.dragging && gesture.moved > LONGPRESS_TOL) {
                clearTimeout(gesture.longPress);
            }
            pumpMove(dx * moveScale, dy2 * moveScale);
        }
    });

    function endPointer(e) {
        if (!pointers.has(e.pointerId)) { return; }
        pointers.delete(e.pointerId);
        if (pointers.size > 0 || !gesture) { return; }

        var dur = Date.now() - gesture.t0;
        if (gesture.mode === "drag") {
            clearTimeout(gesture.longPress);
            send({ type: "mouseup", button: "left" });
            pad.classList.remove("dragging");
        } else if (gesture.mode === "two" && two) {
            if (two.moved < 12 && Date.now() - two.t0 < 320) {
                send({ type: "click", button: "right" });
            }
        } else if (gesture.mode === "move") {
            clearTimeout(gesture.longPress);
            if (gesture.moved < 12 && dur < 320) {
                send({ type: "click", button: "left" });
                vibrate(8);
            }
        }
        if (moveTimer) {
            clearTimeout(moveTimer);
            moveTimer = null;
            sendMove();
        }
        gesture = null;
        two = null;
        cursorDot.classList.remove("show");
    }

    pad.addEventListener("pointerup", endPointer);
    pad.addEventListener("pointercancel", endPointer);
    pad.addEventListener("contextmenu", function (e) { e.preventDefault(); });

    /* ---------------- 按键 / 组合键 / 左右键 ---------------- */
    document.querySelectorAll("[data-key]").forEach(function (btn) {
        btn.addEventListener("click", function () {
            send({ type: "key", key: btn.dataset.key });
        });
    });

    document.querySelectorAll("[data-combo]").forEach(function (btn) {
        btn.addEventListener("click", function () {
            // 支持多修饰键：ctrl+c / win+shift+s
            var parts = btn.dataset.combo.split("+");
            var key = parts.pop();
            send({ type: "keycombo", modifier: parts.join("+"), key: key });
        });
    });

    // 标点符号直接按 Unicode 文本发送，不受输入法影响
    document.querySelectorAll("[data-text]").forEach(function (btn) {
        btn.addEventListener("click", function () {
            send({ type: "type", text: btn.dataset.text });
        });
    });

    function bindHold(btn, button) {
        var release = function () {
            send({ type: "mouseup", button: button });
            btn.classList.remove("held");
        };
        btn.addEventListener("pointerdown", function (e) {
            e.preventDefault();
            send({ type: "mousedown", button: button });
            btn.classList.add("held");
        });
        btn.addEventListener("pointerup", function (e) { e.preventDefault(); release(); });
        btn.addEventListener("pointercancel", release);
        btn.addEventListener("pointerleave", function () { if (btn.classList.contains("held")) { release(); } });
    }
    bindHold($("btnLeft"), "left");
    bindHold($("btnRight"), "right");

    /* ---------------- 文字输入 ---------------- */
    function flushTyping() {
        var v = typing.value;
        if (!v) { return; }
        send({ type: "type", text: v });
        typing.value = "";
    }
    $("btnSend").addEventListener("click", flushTyping);
    typing.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); flushTyping(); }
    });

    /* ---------------- 语音输入 ---------------- */
    $("btnVoice").addEventListener("click", function () {
        // App 里有原生语音识别，优先用它（WebView 不支持 Web Speech API）
        if (window.Android && Android.startVoice) {
            try { Android.startVoice(); return; } catch (e) { }
        }
        var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
            flash("浏览器不支持语音，请用 App 或输入法麦克风");
            return;
        }
        var rec = new SR();
        rec.lang = "zh-CN";
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        rec.onresult = function (ev) {
            var text = ev.results[0][0].transcript;
            if (text) { window.__onVoice(text); }
        };
        rec.onerror = function () { flash("语音识别失败，再试一次"); };
        try { rec.start(); } catch (err) { flash("语音启动失败"); }
    });

    // App 的语音识别结果通过它回传
    window.__onVoice = function (text) {
        if (!text) { return; }
        send({ type: "type", text: text });
        flash("已发送：" + (text.length > 10 ? text.slice(0, 10) + "…" : text));
    };

    // 手机没有系统语音识别时：退回输入法语音（聚焦输入框弹软键盘）
    window.__noVoice = function () {
        var panes = document.querySelectorAll(".pane");
        panes.forEach(function (p) { p.classList.toggle("on", p.id === "pane-key"); });
        document.querySelectorAll("#tabs button").forEach(function (b) {
            b.classList.toggle("on", b.dataset.pane === "pane-key");
        });
        var t = $("typing");
        if (t) { t.focus(); }
        flash("手机没有系统语音，请点输入法的麦克风");
    };

    /* ---------------- 横屏 ---------------- */
    $("btnRotate").addEventListener("click", function () {
        if (screen.orientation && screen.orientation.lock) {
            var landscape = screen.orientation.type.indexOf("landscape") === 0;
            screen.orientation.lock(landscape ? "portrait" : "landscape").catch(function () {
                flash("浏览器不支持锁定方向，请手动旋转");
            });
        } else {
            flash("浏览器不支持锁定方向，请手动旋转");
        }
    });

    /* ---------------- 底部面板 ---------------- */
    $("tabs").addEventListener("click", function (e) {
        var btn = e.target.closest("[data-pane]");
        if (!btn) { return; }
        var pane = $(btn.dataset.pane);
        var wasOn = pane.classList.contains("on");
        document.querySelectorAll(".pane").forEach(function (p) { p.classList.remove("on"); });
        document.querySelectorAll("#tabs button").forEach(function (b) { b.classList.remove("on"); });
        if (!wasOn) {
            pane.classList.add("on");
            btn.classList.add("on");
        } else if (btn.dataset.pane === "pane-key") {
            typing.blur();
        }
    });

    /* ---------------- 光标速度 ---------------- */
    (function initSpeed() {
        var el = $("speed");
        var label = $("speedVal");
        if (!el) { return; }
        el.value = moveScale;
        label.textContent = moveScale.toFixed(1) + "×";
        el.addEventListener("input", function () {
            moveScale = parseFloat(el.value) || 1.6;
            label.textContent = moveScale.toFixed(1) + "×";
            try { localStorage.setItem("pr.speed", moveScale); } catch (e) { }
        });
    })();

    /* ---------------- 启动 ---------------- */
    setStatus("未连接", false);
    connect();
})();
