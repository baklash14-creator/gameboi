/* avatar.js: let players set a profile picture (shown on profiles and on posters). */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  var E = function (s) { return esc(s); };
  var toast = function (m) { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  var oMe = views["/me"];
  if (oMe) views["/me"] = async function () {
    var out = await Promise.all([oMe.apply(this, arguments), user ? sb.from("profiles").select("avatar_url,username").eq("id", user.id).maybeSingle() : null]);
    var h = out[0], p = out[1] && out[1].data; if (!user) return h;
    var name = (p && p.username) || "You", url = p && p.avatar_url;
    var card = '<div class="av-card"><div class="av-pic" id="avPic">' + (url ? '<img alt="Your profile picture" src="' + E(url) + '">' : '<span>' + E(name.charAt(0).toUpperCase()) + '</span>') + '</div>' +
      '<div><b>Your profile picture</b><p class="muted sm">Shown on your profile and on match posters.</p>' +
      '<label class="btn sm">' + (url ? "Change picture" : "Add picture") + '<input type="file" id="avIn" accept="image/*" hidden></label></div></div>';
    var box = document.createElement("div"); box.innerHTML = h;
    var bn = box.querySelector(".banner");
    if (bn) { bn.insertAdjacentHTML("afterend", card); return box.innerHTML; }
    return card + h;
  };
  async function square(file) {
    var bmp = await createImageBitmap(file), s = Math.min(bmp.width, bmp.height), cv = document.createElement("canvas");
    cv.width = cv.height = 400;
    cv.getContext("2d").drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 400, 400);
    return new Promise(function (ok) { cv.toBlob(ok, "image/jpeg", 0.85); });
  }
  document.addEventListener("change", async function (e) {
    if (e.target.id !== "avIn") return;
    var f = e.target.files[0]; e.target.value = ""; if (!f || !user) return;
    if (!/^image\//.test(f.type)) return toast("Please choose a picture.");
    toast("Uploading…");
    try {
      var blob = await square(f), path = user.id + "/avatar-" + Date.now() + ".jpg";
      var up = await sb.storage.from("listing-images").upload(path, blob, { contentType: "image/jpeg" });
      if (up.error) return toast(up.error.message);
      var url = sb.storage.from("listing-images").getPublicUrl(path).data.publicUrl;
      var r = await sb.from("profiles").update({ avatar_url: url }).eq("id", user.id);
      if (r.error) return toast(r.error.message);
      toast("Profile picture saved"); route();
    } catch (x) { toast("Could not use that picture."); }
  });
  if (typeof route === "function") route();
})();
