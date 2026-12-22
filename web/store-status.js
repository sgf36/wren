/* Wren site: live store status for the "Get the app" cards (22 Dec 2026).
 *
 * Reads /store-status.php (same origin; public catalogue lookups, cached on
 * the server) and fills each <li data-store> inside #store-status: "Version X"
 * when the store lists Wren, "Not listed yet" with the badge dimmed and
 * disabled when it does not. Labels come from the list's data-label-*
 * attributes so every language carries its own wording. The badge links keep
 * their campaign-tagged hrefs from the markup.
 *
 * Same logic as the I've Moved site's site.js (fillStatus / loadStatus). No
 * analytics here; see analytics.js (consent-gated).
 */
(function () {
  "use strict";

  var STATUS_URL = "/store-status.php";

  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function fillStatus(data) {
    var root = $("#store-status");
    if (!root || !data || !data.stores) return;

    var labels = {
      listed: root.getAttribute("data-label-listed") || "Listed",
      notListed: root.getAttribute("data-label-not-listed") || "Not listed yet",
      version: root.getAttribute("data-label-version") || "Version {version}",
      error: root.getAttribute("data-label-error") || "Could not check right now",
    };

    $$("[data-store]", root).forEach(function (el) {
      var id = el.getAttribute("data-store");
      var store = null;
      for (var i = 0; i < data.stores.length; i++) {
        if (data.stores[i].id === id) {
          store = data.stores[i];
          break;
        }
      }
      var badge = $(".store-badge", el);
      var meta = $(".store-meta", el);
      if (!store) {
        if (meta) meta.textContent = labels.error;
        el.classList.add("is-unknown");
        if (badge) {
          badge.setAttribute("aria-disabled", "true");
          badge.removeAttribute("href");
        }
        return;
      }
      if (store.error && !store.listed) {
        if (meta) meta.textContent = labels.error;
        el.classList.add("is-unknown");
        return;
      }
      if (store.listed) {
        el.classList.add("is-listed");
        el.classList.remove("is-unlisted");
        if (meta) {
          meta.textContent = store.version
            ? labels.version.replace("{version}", store.version)
            : labels.listed;
        }
      } else {
        el.classList.add("is-unlisted");
        el.classList.remove("is-listed");
        if (meta) meta.textContent = labels.notListed;
        /* Footer: an unlisted store stays named but is not a link. */
        var foot = $('[data-foot-store="' + id + '"]');
        var footLink = foot && $("a", foot);
        if (footLink) {
          var plain = document.createElement("span");
          plain.textContent = footLink.textContent + " \u00b7 " + labels.notListed;
          plain.className = "foot-unlisted";
          foot.replaceChild(plain, footLink);
        }
        if (badge) {
          badge.classList.add("is-disabled");
          badge.setAttribute("aria-disabled", "true");
          badge.addEventListener("click", function (e) {
            e.preventDefault();
          });
        }
      }
    });
  }

  function loadStatus() {
    var root = $("#store-status");
    if (!root || typeof fetch !== "function") return;
    fetch(STATUS_URL, { credentials: "same-origin", cache: "no-cache" })
      .then(function (r) {
        if (!r.ok) throw new Error("status " + r.status);
        return r.json();
      })
      .then(fillStatus)
      .catch(function () {
        $$("[data-store] .store-meta", root).forEach(function (el) {
          el.textContent =
            root.getAttribute("data-label-error") || "Could not check right now";
        });
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", loadStatus);
  } else {
    loadStatus();
  }
})();
