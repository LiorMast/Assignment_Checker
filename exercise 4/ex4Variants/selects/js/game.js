// לוטו עם רשימות בחירה

let money = 1000;
let finished = false;
const numberSelects = document.querySelectorAll(".num");
const strongSelect = document.getElementById("strong");
const dlg = document.getElementById("dlg");

// מילוי האפשרויות ברשימות
function fillOptions(select, max) {
    select.innerHTML = '<option value="">בחר</option>';
    for (let i = 1; i <= max; i++) {
        select.innerHTML += '<option value="' + i + '">' + i + '</option>';
    }
}
numberSelects.forEach(function (s) {
    fillOptions(s, 37);
});
fillOptions(strongSelect, 7);

// ההגרלה הבאה מוכנה מראש: ערבוב של 1-37 ולקיחת 6 הראשונים
function prepareDraw() {
    const all = [];
    for (let i = 1; i <= 37; i++) {
        all.push(i);
    }
    for (let i = all.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const temp = all[i];
        all[i] = all[j];
        all[j] = temp;
    }
    return { numbers: all.slice(0, 6), strong: Math.floor(Math.random() * 7) + 1 };
}
let nextDraw = prepareDraw();

function message(text) {
    document.getElementById("dlgText").textContent = text;
    dlg.showModal();
}
document.getElementById("dlgClose").addEventListener("click", function () {
    dlg.close();
});

function chosen() {
    const list = [];
    numberSelects.forEach(function (s) {
        if (s.value !== "") {
            list.push(Number(s.value));
        }
    });
    return list;
}

function prizeOf(hits, strongHit) {
    if (hits === 6) {
        return strongHit ? 1000 : 600;
    }
    if (hits >= 4 && strongHit) {
        return 400;
    }
    return 0;
}

document.getElementById("checkBtn").addEventListener("click", function () {
    if (finished) {
        return;
    }
    const mine = chosen();
    const myStrong = Number(strongSelect.value);
    if (mine.length < 6 || strongSelect.value === "") {
        message("צריך לבחור 6 מספרים ומספר חזק");
        return;
    }
    if (new Set(mine).size !== 6) {
        message("אסור לבחור אותו מספר פעמיים");
        return;
    }
    const draw = nextDraw;
    let hits = 0;
    mine.forEach(function (n) {
        if (draw.numbers.includes(n)) {
            hits++;
        }
    });
    const prize = prizeOf(hits, myStrong === draw.strong);
    money = money - 300 + prize;
    document.getElementById("money").textContent = money;
    document.getElementById("drawLine").textContent = "המספרים שעלו: " + draw.numbers.join(" - ");
    document.getElementById("strongLine").textContent = "המספר החזק: " + draw.strong;
    document.getElementById("mineLine").textContent = "הבחירה שלך: " + mine.join(" - ") + " | חזק " + myStrong;
    document.getElementById("outcome").textContent = prize > 0 ? "ניצחון! זכית ב-" + prize + " ₪" : "הפסד, נסה שוב";
    numberSelects.forEach(function (s) {
        s.selectedIndex = 0;
    });
    strongSelect.selectedIndex = 0;
    nextDraw = prepareDraw();
    if (money < 300) {
        endGame("נגמר הכסף - המשחק נגמר");
    }
});

document.getElementById("autoBtn").addEventListener("click", function () {
    if (finished) {
        return;
    }
    const used = [];
    numberSelects.forEach(function (s) {
        let n = Math.floor(Math.random() * 37) + 1;
        while (used.includes(n)) {
            n = Math.floor(Math.random() * 37) + 1;
        }
        used.push(n);
        s.value = n;
    });
    strongSelect.value = Math.floor(Math.random() * 7) + 1;
});

document.getElementById("endBtn").addEventListener("click", function () {
    endGame("המשחק הסתיים");
});

function endGame(text) {
    finished = true;
    message(text + ". הסכום הסופי: " + money + " ₪");
    document.querySelectorAll("select, .buttons button").forEach(function (el) {
        el.disabled = true;
    });
}
