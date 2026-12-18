(function () {
  "use strict";

  var listeners = new Set();

  function request(path, options) {
    var controller = new AbortController();
    var timeout = setTimeout(function () { controller.abort(); }, 20000);
    return fetch(path, Object.assign({}, options, { signal: controller.signal })).then(function (response) {
      if (!response.ok) {
        return response.json().catch(function () { return {}; }).then(function (payload) {
          throw new Error(payload.error || ("The tree server returned HTTP " + response.status + "."));
        });
      }
      return response.json();
    }).finally(function () {
      clearTimeout(timeout);
    });
  }

  function write(path, method, data) {
    return request(path, {
      method: method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    }).then(function (result) {
      listeners.forEach(function (refresh) { refresh(); });
      return result;
    });
  }

  var wishesApi = {
    add: function (data) {
      return write("/api/greetings", "POST", { name: data.name, message: data.message });
    },
    doc: function (id) {
      return {
        update: function (data) {
          return write("/api/greetings/" + encodeURIComponent(id), "PATCH", { opened: data.opened });
        }
      };
    },
    limit: function () {
      return this;
    },
    onSnapshot: function (_options, onData) {
      var active = true;
      var running = false;
      var again = false;
      var timer;
      var records = [];
      var connected = true;

      function emit(fromCache) {
        if (!active) return;
        onData({
          metadata: { fromCache: fromCache },
          forEach: function (callback) {
            records.forEach(function (data) {
              callback({ id: data.id, data: function () { return data; } });
            });
          }
        });
      }

      function refresh() {
        if (!active) return;
        clearTimeout(timer);
        if (running) {
          again = true;
          return;
        }
        running = true;
        request("/api/greetings", { cache: "no-store" }).then(function (data) {
          if (!Array.isArray(data)) throw new Error("The tree server returned invalid greetings.");
          records = data;
          connected = true;
          emit(false);
        }).catch(function (error) {
          if (connected) console.error("Could not refresh greetings:", error);
          connected = false;
          emit(true);
        }).finally(function () {
          running = false;
          if (!active) return;
          if (again) {
            again = false;
            refresh();
          } else {
            timer = setTimeout(refresh, 2000);
          }
        });
      }

      listeners.add(refresh);
      if (Array.isArray(window.LOCAL_INITIAL_GREETINGS)) {
        records = window.LOCAL_INITIAL_GREETINGS;
        delete window.LOCAL_INITIAL_GREETINGS;
        emit(false);
        timer = setTimeout(refresh, 2000);
      } else {
        refresh();
      }

      return function () {
        active = false;
        clearTimeout(timer);
        listeners.delete(refresh);
      };
    }
  };

  var status = document.getElementById("connection");
  var notice = document.getElementById("notice");
  var formStatus = document.getElementById("form-status");
  var isOnline = navigator.onLine;

  function showError(message) {
    if (notice) {
      notice.textContent = message;
      notice.hidden = false;
    }
    if (formStatus) formStatus.textContent = message;
  }

  function updateConnection() {
    if (!status) return;
    status.textContent = isOnline ? "LIVE · CONNECTED" : "RECONNECTING...";
    status.classList.toggle("offline", !isOnline);
  }

  window.addEventListener("offline", function () {
    isOnline = false;
    updateConnection();
  });
  window.addEventListener("online", function () {
    isOnline = true;
    if (status) status.textContent = "RECONNECTING...";
  });

  var form = document.getElementById("wish-form");
  if (form) {
    var nameInput = document.getElementById("name");
    var messageInput = document.getElementById("message");
    var submit = document.getElementById("submit-wish");
    messageInput.addEventListener("input", function () {
      document.getElementById("characters").textContent = messageInput.value.length;
    });
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var name = nameInput.value.trim();
      var message = messageInput.value.trim();
      if (!name || !message) {
        formStatus.textContent = "Please enter your name and a greeting.";
        return;
      }
      if (!navigator.onLine) {
        formStatus.textContent = "You’re offline. Reconnect to send your greeting.";
        return;
      }
      submit.disabled = true;
      formStatus.textContent = "Sending your greeting...";
      var minDelay = new Promise(function (resolve) { setTimeout(resolve, 2500); });
      Promise.all([
        wishesApi.add({ name: name, message: message }),
        minDelay
      ]).then(function () {
        window.location.href = "index.html";
      }).catch(function (error) {
        console.error("Could not submit greeting:", error);
        formStatus.textContent = error.message || "Your greeting could not be confirmed. Check the tree before trying again.";
        submit.disabled = false;
      });
    });
    formStatus.textContent = "";
    submit.disabled = false;
  }

  var ornamentLayer = document.getElementById("ornaments");
  if (ornamentLayer) {
    var svgNS = "http://www.w3.org/2000/svg";
    var colors = ["red", "gold", "silver", "blue"];
    var localOpened = new Set();
    var documents = new Map();
    var elements = new Map();
    var mode = document.getElementById("reveal-mode");
    var dialog = document.getElementById("wish-dialog");
    var initialSnapshot = true;

    function hash(text, seed) {
      var value = seed;
      for (var i = 0; i < text.length; i++) {
        value ^= text.charCodeAt(i);
        value = Math.imul(value, 16777619);
      }
      return value >>> 0;
    }

    function isOpened(id, data) {
      return mode.value === "shared" ? data.opened === true : localOpened.has(id);
    }

    function updateCounts() {
      var opened = 0;
      documents.forEach(function (data, id) {
        if (isOpened(id, data)) opened++;
      });
      document.getElementById("wish-count").textContent = documents.size;
      document.getElementById("opened-count").textContent = opened;
    }

    function refreshOrnaments() {
      documents.forEach(function (data, id) {
        var element = elements.get(id);
        if (element) {
          var opened = isOpened(id, data);
          element.classList.toggle("opened", opened);
          element.setAttribute("aria-label", opened ? "Read opened greeting" : "Open sealed greeting");
        }
      });
      updateCounts();
    }

    function openWish(id) {
      var data = documents.get(id);
      if (!data) return;
      if (mode.value === "individual") {
        localOpened.add(id);
        refreshOrnaments();
      } else if (!data.opened) {
        wishesApi.doc(id).update({ opened: true }).catch(function (error) {
          console.error("Could not share opened state:", error);
          showError("Could not share this reveal. Check your connection and try again.");
        });
      }
      document.getElementById("dialog-name").textContent = data.name;
      document.getElementById("dialog-message").textContent = data.message;
      if (!dialog.open) dialog.showModal();
    }

    function addOrnament(id, animate) {
      var h1 = hash(id, 2166136261);
      var h2 = hash(id, 2246822519);
      // Distribute points over the tree's triangular interior, weighted by area.
      var depth = Math.sqrt((h1 + 0.5) / 4294967296);
      var y = 175 + depth * 581;
      var halfWidth = 36 + depth * 244;
      var x = 400 + ((h2 / 4294967295) * 2 - 1) * halfWidth;

      var group = document.createElementNS(svgNS, "g");
      group.setAttribute("transform", "translate(" + x.toFixed(2) + " " + y.toFixed(2) + ")");
      group.setAttribute("class", "ornament" + (animate ? " new-ornament" : ""));
      group.setAttribute("role", "button");
      group.setAttribute("tabindex", "0");

      function part(tag, attributes) {
        var element = document.createElementNS(svgNS, tag);
        Object.keys(attributes).forEach(function (name) {
          element.setAttribute(name, attributes[name]);
        });
        group.appendChild(element);
        return element;
      }

      var shape = (hash(id, 668265263) >>> 8) % 3;
      var pattern = (hash(id, 374761393) >>> 8) % 4;
      var color = colors[(hash(id, 3266489917) >>> 8) % colors.length];

      part("circle", { cx: "0", cy: "-25", r: "4", fill: "none", stroke: "#e9ce8f", "stroke-width": "2" });
      part("rect", { x: "-6", y: "-22", width: "12", height: "7", rx: "2", fill: "#dfbf7e", stroke: "#a77a3f", "stroke-width": "1" });

      var body;
      if (shape === 0) {
        body = part("circle", { r: "18" });
      } else if (shape === 1) {
        body = part("ellipse", { rx: "15", ry: "19" });
      } else {
        body = part("path", { d: "M0-19C-4-13-15-9-15 3a15 15 0 0 0 30 0C15-9 4-13 0-19Z" });
      }
      body.setAttribute("class", "ornament-body");
      body.setAttribute("fill", "url(#" + color + ")");
      body.setAttribute("stroke", "#f6dfad");
      body.setAttribute("stroke-opacity", ".45");
      body.setAttribute("stroke-width", "1");

      if (pattern === 0) {
        part("path", { d: "M-12-3Q0 3 12-3M-12 3Q0 9 12 3", fill: "none", stroke: "#fff0be", "stroke-width": "1.7", opacity: ".9" });
      } else if (pattern === 1) {
        part("path", { d: "M0-9V9M-8-4.5 8 4.5M-8 4.5 8-4.5", fill: "none", stroke: "#fff4d2", "stroke-width": "1.8", "stroke-linecap": "round", opacity: ".9" });
      } else if (pattern === 2) {
        part("path", { d: "m0-10 2.5 6.5 7 .3-5.5 4.5 2 6.7L0 4l-6 4 2-6.7-5.5-4.5 7-.3z", fill: "#fff0bf", opacity: ".9" });
      } else {
        [-8, 0, 8].forEach(function (cx) {
          part("circle", { cx: String(cx), cy: "2", r: "2", fill: "#fff1c8", opacity: ".9" });
        });
        part("path", { d: "M-10-4Q0 0 10-4M-10 8Q0 12 10 8", fill: "none", stroke: "#fff0be", "stroke-width": "1.2", opacity: ".75" });
      }
      part("ellipse", { cx: "-6", cy: "-9", rx: "4", ry: "2", transform: "rotate(-35 -6 -9)", fill: "white", opacity: ".8" });

      group.addEventListener("click", function () { openWish(id); });
      group.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openWish(id);
        }
      });

      ornamentLayer.appendChild(group);
      elements.set(id, group);
    }

    function applyDocuments(next) {
      next.forEach(function (data, id) {
        documents.set(id, data);
        if (!elements.has(id)) addOrnament(id, !initialSnapshot);
      });
      elements.forEach(function (element, id) {
        if (!next.has(id)) {
          element.remove();
          elements.delete(id);
          documents.delete(id);
          localOpened.delete(id);
        }
      });
      initialSnapshot = false;
      refreshOrnaments();
    }

    mode.addEventListener("change", function () {
      document.getElementById("mode-help").textContent = mode.value === "shared"
        ? "Reveals are saved and visible on screens in shared mode."
        : "Opened greetings stay open only on this screen.";
      refreshOrnaments();
    });
    dialog.querySelector(".dialog-close").addEventListener("click", function () { dialog.close(); });
    dialog.addEventListener("click", function (event) {
      if (event.target === dialog) dialog.close();
    });

    wishesApi.onSnapshot({ includeMetadataChanges: true }, function (snapshot) {
      isOnline = navigator.onLine && !snapshot.metadata.fromCache;
      updateConnection();
      if (notice && isOnline) notice.hidden = true;
      var next = new Map();
      snapshot.forEach(function (doc) {
        var data = doc.data();
        if (typeof data.name !== "string" || typeof data.message !== "string") return;
        next.set(doc.id, data);
      });
      applyDocuments(next);
    });
  } else {
    wishesApi.limit(1).onSnapshot({ includeMetadataChanges: true }, function (snapshot) {
      isOnline = navigator.onLine && !snapshot.metadata.fromCache;
      updateConnection();
    });
  }
})();
