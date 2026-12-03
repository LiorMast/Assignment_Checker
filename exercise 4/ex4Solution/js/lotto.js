// Lotto game – home exercise 4

// Game constants
const TICKET_PRICE = 300;
const START_MONEY = 1000;

// Game state
let money = START_MONEY;
let gameOver = false;

// Page elements
const ticket = document.getElementById("ticket");
const moneySpan = document.getElementById("money");
const message = document.getElementById("message");
const outcome = document.getElementById("outcome");
const results = document.getElementById("results");
const drawnBalls = document.getElementById("drawnBalls");
const drawnStrong = document.getElementById("drawnStrong");
const pickedBalls = document.getElementById("pickedBalls");
const pickedStrong = document.getElementById("pickedStrong");
const checkButton = document.getElementById("checkButton");
const autoButton = document.getElementById("autoButton");
const endButton = document.getElementById("endButton");

checkButton.addEventListener("click", checkDraw);
autoButton.addEventListener("click", autoFill);
endButton.addEventListener("click", function () {
    endGame("המשחק הסתיים לבקשתך.");
});

// A whole random number from 1 to max
function randomNumber(max) {
    return Math.floor(Math.random() * max) + 1;
}

// count different random numbers from 1 to max
function differentNumbers(count, max) {
    const numbers = [];
    while (numbers.length < count) {
        const n = randomNumber(max);
        if (!numbers.includes(n)) {
            numbers.push(n);
        }
    }
    return numbers;
}

// The numbers the player chose
function chosenNumbers() {
    const boxes = document.querySelectorAll('input[name="number"]:checked');
    return Array.from(boxes).map(function (box) {
        return Number(box.value);
    });
}

// The strong number the player chose (0 when none)
function chosenStrong() {
    const radio = document.querySelector('input[name="strong"]:checked');
    return radio ? Number(radio.value) : 0;
}

// The prize for this ticket: only one prize per draw
function prizeFor(hits, strongHit) {
    if (hits === 6 && strongHit) {
        return 1000;
    }
    if (hits === 6) {
        return 600;
    }
    if (hits >= 4 && strongHit) {
        return 400;
    }
    return 0;
}

function showMessage(text) {
    message.textContent = text;
}

function updateMoney() {
    moneySpan.textContent = money;
}

// Adds a ball with the number n to a row of results
function addBall(row, n, extraClass) {
    const ball = document.createElement("span");
    ball.className = "result-ball " + extraClass;
    ball.textContent = n;
    row.appendChild(ball);
}

function showResults(drawn, strong, picked, myStrong, prize) {
    drawnBalls.innerHTML = "";
    drawnStrong.innerHTML = "";
    pickedBalls.innerHTML = "";
    pickedStrong.innerHTML = "";
    // The drawn numbers are revealed one after the other
    drawn.forEach(function (n, i) {
        setTimeout(function () {
            addBall(drawnBalls, n, "drawn");
        }, i * 250);
    });
    setTimeout(function () {
        addBall(drawnStrong, strong, "drawn strong");
    }, 6 * 250);
    picked.forEach(function (n) {
        addBall(pickedBalls, n, drawn.includes(n) ? "hit" : "");
    });
    addBall(pickedStrong, myStrong, myStrong === strong ? "hit" : "");

    // Win or lose animation: the class is removed and added again for each draw
    results.classList.remove("win", "lose");
    void results.offsetWidth;
    if (prize > 0) {
        outcome.textContent = "כל הכבוד! זכית ב-" + prize + " ₪";
        results.classList.add("win");
    } else {
        outcome.textContent = "לא זכית הפעם, נסה שוב!";
        results.classList.add("lose");
    }
}

function checkDraw() {
    if (gameOver) {
        return;
    }
    const picked = chosenNumbers();
    const myStrong = chosenStrong();
    if (picked.length !== 6 || myStrong === 0) {
        showMessage("יש לבחור בדיוק 6 מספרים ומספר חזק אחד לפני בדיקת ההגרלה.");
        return;
    }
    if (money < TICKET_PRICE) {
        endGame("אין לך מספיק כסף להגרלה נוספת.");
        return;
    }
    showMessage("");

    // A new draw for every ticket
    const drawn = differentNumbers(6, 37);
    const strong = randomNumber(7);

    const hits = picked.filter(function (n) {
        return drawn.includes(n);
    }).length;
    const prize = prizeFor(hits, myStrong === strong);
    money = money - TICKET_PRICE + prize;

    showResults(drawn, strong, picked, myStrong, prize);
    updateMoney();
    ticket.reset();

    if (money < TICKET_PRICE) {
        endGame("נגמר לך הכסף להגרלות.");
    }
}

// "Lucky pick": 6 different numbers and a strong number at random, instead of the current choice
function autoFill() {
    if (gameOver) {
        return;
    }
    ticket.reset();
    const numbers = differentNumbers(6, 37);
    numbers.forEach(function (n) {
        document.querySelector('input[name="number"][value="' + n + '"]').checked = true;
    });
    const strong = randomNumber(7);
    document.querySelector('input[name="strong"][value="' + strong + '"]').checked = true;
    showMessage("");
}

// The game is over: no more tickets
function endGame(reason) {
    gameOver = true;
    showMessage(reason + " הסכום הסופי שלך: " + money + " ₪");
    const controls = ticket.querySelectorAll("input, button");
    controls.forEach(function (control) {
        control.disabled = true;
    });
    ticket.classList.add("closed");
}
