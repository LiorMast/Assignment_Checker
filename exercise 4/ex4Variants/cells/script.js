// משחק לוטו - תרגיל 4

const board = document.getElementById("board");
const strongBoard = document.getElementById("strongBoard");
const moneyText = document.getElementById("money");
const msg = document.getElementById("msg");
const checkBtn = document.getElementById("check");
const luckyBtn = document.getElementById("lucky");
const finishBtn = document.getElementById("finish");

let selected = [];
let strong = 0;
let gameOver = false;

// הכסף נשמר בדפדפן
let money = Number(localStorage.getItem("lottoMoney")) || 1000;
if (money < 300) {
    money = 1000;
}
showMoney();

// בניית הלוח
for (let i = 1; i <= 37; i++) {
    const cell = document.createElement("div");
    cell.className = "cell";
    cell.textContent = i;
    cell.dataset.num = i;
    board.appendChild(cell);
}
for (let i = 1; i <= 7; i++) {
    const cell = document.createElement("div");
    cell.className = "cell";
    cell.textContent = i;
    cell.dataset.num = i;
    strongBoard.appendChild(cell);
}

// מאזין אחד לכל הלוח
board.addEventListener("click", function (e) {
    if (gameOver || !e.target.classList.contains("cell")) {
        return;
    }
    const n = Number(e.target.dataset.num);
    if (selected.includes(n)) {
        selected = selected.filter(function (x) {
            return x !== n;
        });
        e.target.classList.remove("selected");
    } else if (selected.length === 6) {
        msg.textContent = "אפשר לבחור רק 6 מספרים";
    } else {
        selected.push(n);
        e.target.classList.add("selected");
        msg.textContent = "";
    }
});

strongBoard.addEventListener("click", function (e) {
    if (gameOver || !e.target.classList.contains("cell")) {
        return;
    }
    const n = Number(e.target.dataset.num);
    for (const cell of strongBoard.children) {
        cell.classList.remove("selected");
    }
    if (strong === n) {
        strong = 0;
    } else {
        strong = n;
        e.target.classList.add("selected");
    }
});

// ההגרלה שמורה בתוך פונקציה
const lottery = (function () {
    let last = null;
    function draw() {
        const numbers = [];
        while (numbers.length < 6) {
            const n = Math.floor(Math.random() * 37) + 1;
            if (!numbers.includes(n)) {
                numbers.push(n);
            }
        }
        last = { numbers: numbers, strong: Math.floor(Math.random() * 7) + 1 };
        return last;
    }
    return { draw: draw };
})();

function showMoney() {
    moneyText.textContent = money;
    localStorage.setItem("lottoMoney", money);
}

function clearBoard() {
    selected = [];
    strong = 0;
    for (const cell of document.querySelectorAll(".cell")) {
        cell.classList.remove("selected");
    }
}

function getPrize(hits, strongHit) {
    if (hits === 6 && strongHit) return 1000;
    if (hits === 6) return 600;
    if (hits >= 4 && strongHit) return 400;
    return 0;
}

checkBtn.addEventListener("click", function () {
    if (gameOver) {
        return;
    }
    if (selected.length !== 6 || strong === 0) {
        msg.textContent = "יש לבחור 6 מספרים ומספר חזק לפני ההגרלה";
        return;
    }
    if (money < 300) {
        endGame("אין לך מספיק כסף להגרלה");
        return;
    }
    msg.textContent = "";
    const d = lottery.draw();
    let hits = 0;
    for (const n of selected) {
        if (d.numbers.includes(n)) hits++;
    }
    const prize = getPrize(hits, strong === d.strong);
    money = money - 300 + prize;

    document.getElementById("drawn").textContent = d.numbers.join(", ");
    document.getElementById("drawnStrong").textContent = d.strong;
    document.getElementById("mine").textContent = selected.join(", ");
    document.getElementById("myStrong").textContent = strong;
    document.getElementById("result").textContent = prize > 0 ? "זכית ב-" + prize + " ₪!" : "לא זכית, בהצלחה בפעם הבאה";
    showMoney();
    clearBoard();
    if (money < 300) {
        endGame("נגמר לך הכסף");
    }
});

luckyBtn.addEventListener("click", function () {
    if (gameOver) {
        return;
    }
    clearBoard();
    while (selected.length < 6) {
        const n = Math.floor(Math.random() * 37) + 1;
        if (!selected.includes(n)) {
            selected.push(n);
            board.children[n - 1].classList.add("selected");
        }
    }
    strong = Math.floor(Math.random() * 7) + 1;
    strongBoard.children[strong - 1].classList.add("selected");
});

finishBtn.addEventListener("click", function () {
    if (confirm("לסיים את המשחק?")) {
        endGame("המשחק הסתיים");
    }
});

function endGame(text) {
    gameOver = true;
    msg.textContent = text + ". הסכום הסופי שלך: " + money + " ₪";
    checkBtn.disabled = true;
    luckyBtn.disabled = true;
    finishBtn.disabled = true;
    board.classList.add("locked");
    strongBoard.classList.add("locked");
}
