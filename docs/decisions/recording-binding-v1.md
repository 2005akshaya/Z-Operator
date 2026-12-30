# Extension recording binding v1

Owner-approved internal popup message for companion 0.6.4. No new REST or native endpoints.
The trusted popup sends `popup.record_attached` with v=1, workspace, device, recording,
consent, origin and exact permitted paths after checking the signed-in pilot and paired device.
Only a fresh recording on the attached main document can start. The session ends on detach,
navigation, browser exit, device revocation or a rejected event. Stop the server recording separately.
The existing runner validates ownership, device, active consent and site for each event.
No raw form values, page text, URLs with parameters or credentials are captured.
