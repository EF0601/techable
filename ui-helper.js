import { isSupabaseConfigured } from "./src/lib/supabaseConfig.js";

async function updateAuthUI() {
    const accountBtn = document.getElementById("accountBtn");

    if (!isSupabaseConfigured()) {
        const icon = accountBtn.querySelector("img");
        icon.src = "./media/icons/person_24dp_000_FILL0_wght300_GRAD0_opsz24.svg";
        icon.alt = "account icon";
        icon.title = "open account";
        return;
    }
}

updateAuthUI();
