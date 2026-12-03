// לוטו עם תיבות טקסט

let money = 1000;
let over = false;
let pending = null;
const results = document.getElementById("results");

// סימון אדום למספר מחוץ לטווח
function checkInput(input) {
    const value = Number(input.value);
    const max = Number(input.max);
    if (input.value !== "" && (value < 1 || value > max)) {
        input.classList.add("bad");
    } else {
        input.classList.remove("bad");
    }
}

function rand(max) {
    return Math.floor(Math.random() * max) + 1;
}

// השהיה קטנה למתח
function wait(ms) {
    const start = Date.now();
    while (Date.now() - start < ms) {}
}

function readTicket() {
    const nums = [];
    for (const input of document.querySelectorAll(".num")) {
        nums.push(input.value === "" ? NaN : Number(input.value));
    }
    return nums;
}

function checkTicket() {
    if (over) {
        return;
    }
    const nums = readTicket();
    const strong = document.getElementById("strong").value === "" ? NaN : Number(document.getElementById("strong").value);
    if (nums.some(isNaN) || isNaN(strong)) {
        alert("יש למלא 6 מספרים ומספר חזק");
        return;
    }
    if (nums.some((n) => n < 1 || n > 37 || !Number.isInteger(n)) || strong < 1 || strong > 7) {
        alert("המספרים חייבים להיות בין 1 ל-37 והמספר החזק בין 1 ל-7");
        return;
    }
    if (new Set(nums).size !== 6) {
        alert("כל מספר יכול להופיע פעם אחת בלבד");
        return;
    }
    if (money < 300) {
        endGame("אין מספיק כסף");
        return;
    }
    wait(300);
    const drawn = [];
    while (drawn.length < 6) {
        const n = rand(37);
        if (!drawn.includes(n)) {
            drawn.push(n);
        }
    }
    const drawnStrong = rand(7);
    const hits = nums.filter((n) => drawn.includes(n)).length;
    let prize = 0;
    if (hits === 6 && strong === drawnStrong) {
        prize = 1000;
    } else if (hits === 6) {
        prize = 600;
    } else if (hits >= 4 && strong === drawnStrong) {
        prize = 400;
    }
    money = money - 300 + prize;
    document.getElementById("money").value = money;
    pending = { drawn, drawnStrong, nums, strong, prize };
    // התוצאות מוצגות בסוף האנימציה
    results.classList.remove("reveal");
    void results.offsetWidth;
    results.classList.add("reveal");
    for (const input of document.querySelectorAll("#ticket input[type=number]")) {
        input.value = "";
    }
}

results.addEventListener("animationend", function () {
    if (!pending) {
        return;
    }
    const p = pending;
    pending = null;
    document.getElementById("numbersOut").innerHTML =
        "<p>הוגרלו: " + p.drawn.join(", ") + "</p>" +
        "<p>חזק שהוגרל: " + p.drawnStrong + "</p>" +
        "<p>הניחוש שלך: " + p.nums.join(", ") + " (חזק " + p.strong + ")</p>";
    document.getElementById("outcome").textContent = p.prize > 0 ? "כל הכבוד, זכית ב-" + p.prize + " ₪" : "לא זכית הפעם";
    if (money < 300) {
        endGame("נגמר הכסף");
    }
});

function autoFill() {
    if (over) {
        return;
    }
    const used = [];
    for (const input of document.querySelectorAll(".num")) {
        let n = rand(37);
        while (used.includes(n)) {
            n = rand(37);
        }
        used.push(n);
        input.value = n;
        input.classList.remove("bad");
    }
    document.getElementById("strong").value = rand(7);
}

function endGame(text) {
    over = true;
    alert(text + "! הסכום הסופי שלך: " + money + " ₪");
    for (const input of document.querySelectorAll("#ticket input")) {
        input.disabled = true;
    }
}
