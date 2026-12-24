// Text fields on a TV: a [data-act="edit"] box holds an input, and the TV's keyboard opens when the input gets the
// focus, so it gets it only on purpose: OK on the box starts typing, and the keyboard's Done, Cancel or Back (or
// OK on a PC) stops. While typing, the focus manager is locked and the keys belong to the keyboard.
(function (S) {
  "use strict";

  var editing = null;  // the box being typed in
  var onStop = null;

  function input(box) { return S.$(box.getAttribute("data-input")); }

  function start(box) {
    S.focus.lock(true);
    editing = box;
    box.classList.add("editing");
    input(box).focus();
  }

  function stop() {
    if (!S.focus.isLocked() || !editing) return;
    var box = editing, el = input(box);
    editing = null;
    S.focus.lock(false);
    box.classList.remove("editing");
    if (document.activeElement === el) el.blur();
    S.focus.focus(box);
    if (onStop) onStop(box);
  }

  S.fields = {
    // Makes the boxes inside a screen work. changed(box) runs after each edit.
    init: function (screen, changed) {
      Array.prototype.forEach.call(screen.querySelectorAll("[data-act=\"edit\"]"), function (box) {
        input(box).addEventListener("blur", function () { setTimeout(stop, 0); });
        box.addEventListener("click", function () {
          onStop = changed || null;
          start(box);
        });
      });
    },
    // Keys while a field is being edited. The handler must not cancel them: the on-screen keyboard needs them.
    handleEditingKey: function (e) {
      var done = e.keyCode === 461 || e.keyCode === 13 || e.keyCode === 27;
      if (done) stop();
    },
    value: function (id) { return S.$(id).value.trim(); }
  };
})(window.Streamiso);
