/**
 * Eliminar la cuenta de GymGo desde la web (Google Play pide un enlace fuera de la app).
 * Entra con correo y contraseña y llama al mismo endpoint que la app: POST /auth/me/delete.
 */
document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('deleteForm');
    const status = document.getElementById('deleteStatus');
    const submit = document.getElementById('deleteSubmit');
    const notify = (type, message) => window.siridStatus(status, type, message);

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!form.checkValidity()) {
            notify('error', document.getElementById('confirmDelete').checked
                ? 'Escribe tu correo y tu contraseña.'
                : 'Marca la casilla para confirmar que quieres eliminar tu cuenta.');
            form.reportValidity();
            return;
        }
        const email = document.getElementById('email').value.trim().toLowerCase();
        const password = document.getElementById('password').value;
        notify();
        window.siridLoading(submit, true, 'Eliminando…');
        try {
            const session = await GymGo.api('/auth/login', { method: 'POST', auth: false, body: { email, password } });
            GymGo.saveSession(session);
            await GymGo.api('/auth/me/delete', { method: 'POST', body: { password } });
            GymGo.clearSession();
            form.reset();
            form.querySelectorAll('input, button').forEach((element) => { element.disabled = true; });
            notify('success', 'Tu cuenta fue eliminada. Te enviamos un correo de confirmación.');
            window.siridLoading(submit, false);
            submit.disabled = true;
        } catch (error) {
            GymGo.clearSession();
            let message = error.message;
            if (error.code === 'email_not_verified') {
                message = 'Tu correo aún no está confirmado. Abre la app o inicia sesión en la web para confirmarlo y vuelve a intentarlo.';
            } else if (error.status === 400) {
                message = 'Correo o contraseña incorrectos.';
            }
            notify('error', message);
            window.siridLoading(submit, false);
        }
    });
});
