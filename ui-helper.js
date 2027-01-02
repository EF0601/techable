const root = document.querySelector(":root");
import { isSupabaseConfigured } from "./src/lib/supabaseConfig.js";

async function updateAuthUI() {
    const accountBtn = document.getElementById("accountBtn");

    if (accountBtn && !isSupabaseConfigured()) {
        const icon = accountBtn.querySelector("img");
        icon.src = "./media/icons/person_black.svg";
        icon.alt = "account icon";
        icon.title = "open account";
        checkTheme();
        return;
    }
}

updateAuthUI();

//themes

function checkTheme() {
    const icons = document.querySelectorAll('.icon');
    const properties = getComputedStyle(root);
    if (properties.getPropertyValue('--primary-color') === "#F7FFF7") {
        //theme is dark
        icons.forEach(function name(icon) {
            const source = icon.src;
            if (source.split("_")[1] === "black.svg") {
                icon.src = source.split("_")[0] + "_white.svg";
            }
        })
    } else {
        //theme is white
        icons.forEach(function name(icon) {
            const source = icon.src;
            if (source.split("_")[1] === "white.svg") {
                icon.src = source.split("_")[0] + "_black.svg";
            }
        })
    }
}

checkTheme();

document.getElementById('changeThemeBtn').onclick = function(){
    const properties = getComputedStyle(root);

    if (properties.getPropertyValue('--primary-color') === "#F7FFF7") {
        //theme is dark. change to white
        root.style.setProperty('--primary-color', '#000');
        root.style.setProperty('--primary-bg', "#FFF");
        root.style.setProperty('--secondary-bg', '#F1EFEF');
        root.style.setProperty('--highlight', 'yellow');
        root.style.setProperty('--disabled', '#7c6161');
    } else {
        //theme is white. change to dark
        root.style.setProperty('--primary-color', '#F7FFF7');
        root.style.setProperty('--primary-bg', "#15061F");
        root.style.setProperty('--secondary-bg', '#270c39');
        root.style.setProperty('--highlight', '#FFE66D');
        root.style.setProperty('--disabled', '#CED5CE');
    }

    checkTheme();
}
