{ Ponte entre o MarketPDV e a ACBrLib (LGPL, carregada como biblioteca separada).
  Lê um pedido JSON na entrada, chama as funções na ordem e escreve o resultado na saída.
  Um processo por operação: se a biblioteca travar ou cair, a loja continua vendendo.

  Pedido:   {"lib":"caminho","calls":[{"fn":"NFE_Enviar","args":[1,0,1,0],"out":true}]}
  Resposta: {"calls":[{"fn":"NFE_Enviar","ret":0,"out":"..."}]}  para na primeira que falhar. }
program ponte;
{$mode objfpc}{$H+}
uses
  {$ifdef unix}cthreads, cwstring,{$endif}
  Classes, SysUtils, dynlibs, fpjson, jsonparser;

const
  LIMITE = 16 * 1024 * 1024;

type
  { Em 64 bits, inteiro e ponteiro ocupam a mesma posição na chamada: uma assinatura por quantidade basta. }
  TF0 = function: LongInt; cdecl;
  TF1 = function(a: PtrInt): LongInt; cdecl;
  TF2 = function(a, b: PtrInt): LongInt; cdecl;
  TF3 = function(a, b, c: PtrInt): LongInt; cdecl;
  TF4 = function(a, b, c, d: PtrInt): LongInt; cdecl;
  TF5 = function(a, b, c, d, e: PtrInt): LongInt; cdecl;
  TF6 = function(a, b, c, d, e, f: PtrInt): LongInt; cdecl;
  TF7 = function(a, b, c, d, e, f, g: PtrInt): LongInt; cdecl;
  TF8 = function(a, b, c, d, e, f, g, h: PtrInt): LongInt; cdecl;
  TF9 = function(a, b, c, d, e, f, g, h, i: PtrInt): LongInt; cdecl;

function Chamar(p: Pointer; const v: array of PtrInt; n: Integer): LongInt;
begin
  case n of
    0: Result := TF0(p)();
    1: Result := TF1(p)(v[0]);
    2: Result := TF2(p)(v[0], v[1]);
    3: Result := TF3(p)(v[0], v[1], v[2]);
    4: Result := TF4(p)(v[0], v[1], v[2], v[3]);
    5: Result := TF5(p)(v[0], v[1], v[2], v[3], v[4]);
    6: Result := TF6(p)(v[0], v[1], v[2], v[3], v[4], v[5]);
    7: Result := TF7(p)(v[0], v[1], v[2], v[3], v[4], v[5], v[6]);
    8: Result := TF8(p)(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]);
    9: Result := TF9(p)(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8]);
  else
    raise Exception.Create('Argumentos demais');
  end;
end;

{ Resposta grande nunca repete a operação: o espaço já é reservado de uma vez. }
procedure Executar(lib: TLibHandle; c, r: TJSONObject; buf: PAnsiChar);
var
  a: TJSONArray; p: Pointer; v: array[0..8] of PtrInt; s: array[0..8] of AnsiString; i, n: Integer; tam: LongInt;
begin
  p := GetProcAddress(lib, c.Strings['fn']);
  if p = nil then raise Exception.Create('Função ausente na biblioteca: ' + c.Strings['fn']);
  for i := 0 to 8 do v[i] := 0;
  a := c.Get('args', TJSONArray(nil));
  n := 0;
  if a <> nil then
    for i := 0 to a.Count - 1 do
    begin
      if a[i].JSONType = jtString then begin s[n] := a[i].AsString; v[n] := PtrInt(PAnsiChar(s[n])); end
      else v[n] := a[i].AsInt64;
      Inc(n);
    end;
  if c.Get('out', False) then
  begin
    FillChar(buf^, LIMITE, 0); tam := LIMITE - 1;
    v[n] := PtrInt(buf); v[n + 1] := PtrInt(@tam); Inc(n, 2);
  end;
  r.Add('ret', Chamar(p, v, n));
  if c.Get('out', False) then r.Add('out', StrPas(buf));
end;

{ A biblioteca pode escrever na saída padrão; o resultado sai numa linha com marca própria. }
procedure Responder(o: TJSONObject);
begin
  WriteLn; WriteLn('#PONTE#', o.AsJSON); Flush(Output);
end;

var
  entrada: TStringStream; ent: THandleStream; pedido, item: TJSONObject; chamadas, saida: TJSONArray; resposta: TJSONObject;
  lib: TLibHandle; buf, erro: PAnsiChar; i, k: Integer; nome: string; ultimo: Pointer; tam: LongInt;
begin
  resposta := TJSONObject.Create; saida := TJSONArray.Create; resposta.Add('calls', saida);
  try
    entrada := TStringStream.Create(''); ent := THandleStream.Create(StdInputHandle);
    repeat
      SetLength(nome, 65536); k := ent.Read(nome[1], 65536);
      if k > 0 then entrada.WriteBuffer(nome[1], k);
    until k <= 0;
    pedido := GetJSON(entrada.DataString, False) as TJSONObject;
    lib := LoadLibrary(pedido.Strings['lib']);
    if lib = NilHandle then raise Exception.Create('Biblioteca não abriu: ' + GetLoadErrorStr);
    buf := GetMem(LIMITE);
    chamadas := pedido.Arrays['calls'];
    for i := 0 to chamadas.Count - 1 do
    begin
      item := TJSONObject.Create; item.Add('fn', chamadas.Objects[i].Strings['fn']); saida.Add(item);
      Executar(lib, chamadas.Objects[i], item, buf);
      if item.Integers['ret'] <> 0 then
      begin
        nome := item.Strings['fn']; nome := Copy(nome, 1, Pos('_', nome)) + 'UltimoRetorno';
        ultimo := GetProcAddress(lib, nome);
        if ultimo <> nil then
        begin
          erro := GetMem(LIMITE); FillChar(erro^, LIMITE, 0); tam := LIMITE - 1;
          TF2(ultimo)(PtrInt(erro), PtrInt(@tam)); item.Add('erro', StrPas(erro));
        end;
        Break;
      end;
    end;
  except
    on e: Exception do resposta.Add('falha', e.Message);
  end;
  Responder(resposta);
  { Sai sem descarregar: a limpeza da biblioteca não pode mudar um resultado já escrito. }
  Halt(0);
end.
