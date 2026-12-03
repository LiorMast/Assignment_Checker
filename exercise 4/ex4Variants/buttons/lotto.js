// לוטו עם כפתורים - כל מספר הוא כפתור

let money = 1000;
let myNumbers = [];
let myStrong = 0;
let ended = false;
const boardButtons = document.querySelectorAll("#board .num");
const strongButtons = document.querySelectorAll("#strongBoard .num");

function pick(n) {
    if (ended) {
        return;
    }
    const btn = boardButtons[n - 1];
    if (myNumbers.includes(n)) {
        myNumbers.splice(myNumbers.indexOf(n), 1);
        btn.classList.remove("picked");
    } else {
        myNumbers.push(n);
        btn.classList.add("picked");
    }
}

function pickStrong(n) {
    if (ended) {
        return;
    }
    strongButtons.forEach(function (b) {
        b.classList.remove("picked");
    });
    myStrong = n;
    strongButtons[n - 1].classList.add("picked");
}

function check() {
    if (ended) {
        return;
    }
    if (myNumbers.length !== 6 || myStrong === 0) {
        document.getElementById("status").textContent = "בחרו בדיוק 6 מספרים ומספר חזק";
        return;
    }
    if (money < 300) {
        finish();
        return;
    }
    const drawn = [];
    while (drawn.length < 6) {
        const n = Math.floor(Math.random() * 37) + 1;
        if (drawn.indexOf(n) === -1) {
            drawn.push(n);
        }
    }
    const strong = Math.floor(Math.random() * 7) + 1;
    let hits = 0;
    for (let i = 0; i < myNumbers.length; i++) {
        if (drawn.indexOf(myNumbers[i]) !== -1) {
            hits++;
        }
    }
    let prize = 0;
    if (hits === 6 && myStrong === strong) {
        prize = 1000;
    } else if (hits === 6) {
        prize = 600;
    } else if (hits >= 4 && myStrong === strong) {
        prize = 400;
    }
    money = money - 300 + prize;
    document.getElementById("money").textContent = money;

    // סימון ההגרלה על הלוח
    boardButtons.forEach(function (b) {
        b.classList.remove("drawn", "picked");
    });
    strongButtons.forEach(function (b) {
        b.classList.remove("drawn", "picked");
    });
    drawn.forEach(function (n) {
        boardButtons[n - 1].classList.add("drawn");
    });
    strongButtons[strong - 1].classList.add("drawn");
    document.getElementById("picked").textContent = "בחרת: " + myNumbers.join(", ") + " ומספר חזק " + myStrong;
    document.getElementById("outcome").textContent = prize > 0 ? "יש! זכית ב-" + prize + " ₪" : "אין זכייה הפעם";
    document.getElementById("status").textContent = "";
    myNumbers = [];
    myStrong = 0;
    if (money < 300) {
        finish();
    }
}

function auto() {
    if (ended) {
        return;
    }
    myNumbers = [];
    boardButtons.forEach(function (b) {
        b.classList.remove("picked");
    });
    while (myNumbers.length < 6) {
        const n = Math.floor(Math.random() * 37) + 1;
        if (!myNumbers.includes(n)) {
            pick(n);
        }
    }
    pickStrong(Math.floor(Math.random() * 7) + 1);
}

function finish() {
    ended = true;
    document.getElementById("status").textContent = "המשחק הסתיים, נשארו לך " + money + " ₪";
    document.querySelectorAll("button").forEach(function (b) {
        b.disabled = true;
    });
}
