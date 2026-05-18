# Deploy paper-trader al VPS (desde tu PC)

Este proyecto incluye un script para desplegar `paper-trader` por SSH al VPS y relanzar Docker Compose.

## Requisitos

- Docker corriendo en el VPS.
- Acceso SSH por clave.
- PowerShell en tu PC.

## Comandos

Desde la raiz del repo:

```bash
npm run deploy:paper-trader:vps
```

Variante rapida (sin tests):

```bash
npm run deploy:paper-trader:vps:skip-tests
```

## Que hace el script

1. (Opcional) Ejecuta tests de `paper-trader`.
2. Empaqueta el repo excluyendo artefactos locales (`node_modules`, `dist`, etc.).
3. Sube el paquete por `scp`.
4. Descomprime en el VPS en `/home/trader/trading-str-tester`.
5. Ejecuta `docker compose up -d --build` en `paper-trader/`.
6. Muestra estado y logs recientes del contenedor.

## Parametros custom

Puedes sobreescribir host/clave/ruta remota:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/deploy-paper-trader-vps.ps1 `
  -RemoteHost "trader@77.42.81.202" `
  -KeyPath "C:\Users\Hola Consultores\.ssh\id_ed25519" `
  -RemoteDir "/home/trader/trading-str-tester"
```
