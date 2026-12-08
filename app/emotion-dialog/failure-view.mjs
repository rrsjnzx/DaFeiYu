export function failureText(turn){
 if(turn.state==='cancelled')return '已停止这次回答。';
 if(turn.state==='interrupted')return '上次窗口关闭，回答未完成。';
 if(turn.error==='model_http_402')return '模型余额不足，暂时无法回答。记录已保留，充值后可继续。';
 if(turn.error==='model_http_401')return '模型服务的登录凭据失效，暂时无法回答。';
 if(/work_service_offline|character_response_interrupted|character_service_failed/.test(turn.error??''))return '与常驻后台的连接中断，记录已保留。';
 return '这次回答未完成（'+(turn.error??'unknown_error')+'），可以继续说。';
}
